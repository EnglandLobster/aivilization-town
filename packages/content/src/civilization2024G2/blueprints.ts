/**
 * The three 100-person opening blueprints. Only endowment and public-service facts are written
 * here: who lives with whom is generated deterministically from the county age structure; which
 * local trades open and how many hands they start with is the town's endowment. No cross-town
 * contract, price or preference is preset.
 */
import { civG2TownName, type CivG2CoreTownId, type CivG2TownId } from './namespace';

export type FirmBlueprint = {
  readonly templateId: string;
  readonly name: string;
  readonly hands: number;
  /** A custom trade's data; absent: use the county template of `templateId`. */
  readonly custom?: {
    readonly chain: 'agri-food' | 'building' | 'light-industry' | 'energy-machinery' | 'services';
    readonly industryTag: string;
    readonly form: 'sole' | 'partnership' | 'cooperative';
    readonly placeId: string;
    readonly ownerJob: string;
    readonly workerJobs: readonly string[];
    readonly cash: number;
    readonly fixedCapitalValue: number;
    readonly monthlyRent: number;
    readonly inventory: Readonly<Record<string, number>>;
    readonly buildings: readonly string[];
    readonly line: string;
  };
};

export type PublicPostBlueprint = {
  readonly id: string;
  readonly occupations: readonly { readonly occupationName: string; readonly count: number }[];
};

export type TownBlueprint = {
  readonly townId: CivG2TownId;
  readonly archetype?: CivG2CoreTownId;
  readonly name: string;
  readonly firms: readonly FirmBlueprint[];
  readonly publicEmployers: readonly PublicPostBlueprint[];
  readonly treasury: number;
  readonly bankReserves: number;
};

const school = (teachers: number): PublicPostBlueprint => ({
  id: 'public-school',
  occupations: [{ occupationName: '教师', count: teachers }],
});
const clinic = (doctor: number, nurse: number): PublicPostBlueprint => ({
  id: 'public-clinic',
  occupations: [
    { occupationName: '医生', count: doctor },
    { occupationName: '护士', count: nurse },
  ],
});
const office = (officials: number): PublicPostBlueprint => ({
  id: 'public-office',
  occupations: [{ occupationName: '公务员', count: officials }],
});
const sanitation = (workers: number): PublicPostBlueprint => ({
  id: 'public-sanitation',
  occupations: [{ occupationName: '环卫工', count: workers }],
});

const sandPit: NonNullable<FirmBlueprint['custom']> = {
  chain: 'building',
  industryTag: 'building-materials',
  form: 'sole',
  placeId: 'county-brickworks',
  ownerJob: '砖瓦工',
  workerJobs: ['砖瓦工', '司机'],
  cash: 3_200_000,
  fixedCapitalValue: 7_000_000,
  monthlyRent: 110_000,
  inventory: { 黏土: 400, 砂石: 500, 柴油: 120, 电: 300, 运输服务: 400, 工具: 6 },
  buildings: ['bld-kiln'],
  line: 'dig-sand',
};

const timberYard: NonNullable<FirmBlueprint['custom']> = {
  chain: 'building',
  industryTag: 'timber',
  form: 'sole',
  placeId: 'county-carpentry',
  ownerJob: '木工',
  workerJobs: ['木工', '司机'],
  cash: 3_000_000,
  fixedCapitalValue: 5_500_000,
  monthlyRent: 100_000,
  inventory: { 原木: 120, 柴油: 100, 电: 300, 运输服务: 300, 工具: 8 },
  buildings: ['bld-carpentry'],
  line: 'log-timber',
};

const sawmill: NonNullable<FirmBlueprint['custom']> = {
  chain: 'building',
  industryTag: 'timber',
  form: 'sole',
  placeId: 'county-carpentry',
  ownerJob: '木工',
  workerJobs: ['木工'],
  cash: 3_800_000,
  fixedCapitalValue: 7_000_000,
  monthlyRent: 140_000,
  inventory: { 原木: 90, 板材: 60, 电: 500, 运输服务: 500, 工具: 10 },
  buildings: ['bld-carpentry'],
  line: 'saw-lumber',
};

const shoeWorks: NonNullable<FirmBlueprint['custom']> = {
  chain: 'light-industry',
  industryTag: 'textiles',
  form: 'sole',
  placeId: 'county-garment',
  ownerJob: '成衣工',
  workerJobs: ['成衣工'],
  cash: 3_000_000,
  fixedCapitalValue: 5_500_000,
  monthlyRent: 130_000,
  inventory: { 棉布: 180, 鞋: 30, 五金件: 30, 电: 200, 包装耗材: 100, 工具: 6 },
  buildings: ['bld-garment'],
  line: 'make-shoes',
};

export const CIV_G2_TOWN_BLUEPRINTS: Readonly<Record<CivG2CoreTownId, TownBlueprint>> = {
  // 岭口：取土烧砖、砂石、林木、农业原料；生活服务只有小卖部、面馆、豆腐坊、磨坊。
  lingkou: {
    townId: 'lingkou',
    name: '岭口',
    firms: [
      { templateId: 'farm-coop', name: '岭口种植合作社', hands: 7 },
      { templateId: 'brickworks', name: '岭口砖瓦窑', hands: 6 },
      { templateId: 'sand-pit', name: '岭口采砂取土场', hands: 3, custom: sandPit },
      { templateId: 'timber-yard', name: '岭口林场木材场', hands: 4, custom: timberYard },
      { templateId: 'transport', name: '岭口运输队', hands: 3 },
      { templateId: 'mill', name: '岭口磨坊', hands: 2 },
      { templateId: 'grocery', name: '岭口小卖部', hands: 1 },
      { templateId: 'noodle-shop', name: '岭口面馆', hands: 2 },
      { templateId: 'tofu', name: '岭口豆腐坊', hands: 1 },
      { templateId: 'restaurant', name: '岭口食堂', hands: 1 },
      { templateId: 'teahouse', name: '岭口茶馆', hands: 1 },
      { templateId: 'power-station', name: '岭口变电所', hands: 0 },
    ],
    publicEmployers: [school(2), clinic(1, 1), office(1), sanitation(1)],
    // The county's public-purse calibration: one resident's opening treasury/bank reserve.
    treasury: 100 * 900_000,
    bankReserves: 100 * 240_000,
  },
  // 河湾：建材和轻工，靠外来原料加工；本地不种地、不取土采砂。
  hewan: {
    townId: 'hewan',
    name: '河湾',
    firms: [
      { templateId: 'cement-works', name: '河湾水泥作坊', hands: 4 },
      { templateId: 'sawmill', name: '河湾木材加工场', hands: 2, custom: sawmill },
      { templateId: 'carpentry', name: '河湾家具铺', hands: 3 },
      { templateId: 'textile', name: '河湾纺织作坊', hands: 3 },
      { templateId: 'garment', name: '河湾成衣作坊', hands: 3 },
      { templateId: 'shoe-works', name: '河湾鞋作坊', hands: 3, custom: shoeWorks },
      { templateId: 'hardware', name: '河湾五金作坊', hands: 3 },
      { templateId: 'repair-shop', name: '河湾家电修理铺', hands: 1 },
      { templateId: 'transport', name: '河湾运输队', hands: 2 },
      { templateId: 'grocery', name: '河湾小卖部', hands: 1 },
      { templateId: 'supermarket', name: '河湾超市', hands: 2 },
      { templateId: 'noodle-shop', name: '河湾面馆', hands: 1 },
      { templateId: 'restaurant', name: '河湾食堂', hands: 1 },
      { templateId: 'power-station', name: '河湾变电所', hands: 0 },
    ],
    publicEmployers: [school(2), clinic(1, 1), office(1), sanitation(1)],
    treasury: 100 * 900_000,
    bankReserves: 100 * 240_000,
  },
  // 城关：商贸、餐饮、食品加工、生活服务、政务、教育医疗、银行；本地不产建材和工业品。
  chengguan: {
    townId: 'chengguan',
    name: '城关',
    firms: [
      { templateId: 'mill', name: '城关磨坊', hands: 2 },
      { templateId: 'slaughter', name: '城关屠宰点', hands: 1 },
      { templateId: 'tofu', name: '城关豆腐坊', hands: 1 },
      { templateId: 'oil-press', name: '城关油坊', hands: 1 },
      { templateId: 'noodle-shop', name: '城关面馆', hands: 2 },
      { templateId: 'restaurant', name: '城关饭店', hands: 2 },
      { templateId: 'teahouse', name: '城关茶馆', hands: 1 },
      { templateId: 'tavern', name: '城关酒馆', hands: 1 },
      { templateId: 'grocery', name: '城关小卖部', hands: 1 },
      { templateId: 'supermarket', name: '城关超市', hands: 1 },
      { templateId: 'inn', name: '城关旅馆', hands: 2 },
      { templateId: 'barber', name: '城关理发店', hands: 1 },
      { templateId: 'gym', name: '城关球馆', hands: 1 },
      { templateId: 'vocational', name: '城关职教班', hands: 1 },
      { templateId: 'repair-shop', name: '城关家电修理铺', hands: 1 },
      { templateId: 'transport', name: '城关运输队', hands: 2 },
      { templateId: 'power-station', name: '城关变电所', hands: 0 },
    ],
    publicEmployers: [
      school(2),
      {
        id: 'public-middle',
        occupations: [{ occupationName: '教师', count: 2 }],
      },
      clinic(1, 1),
      office(3),
      sanitation(1),
      {
        id: 'public-vocational',
        occupations: [{ occupationName: '职教教师', count: 1 }],
      },
    ],
    treasury: 100 * 900_000,
    bankReserves: 100 * 240_000,
  },
};

/** Which core town's endowment each member town uses in the ten-town preset. */
export const CIV_G2_TOWN_ARCHETYPES: Readonly<Record<CivG2TownId, CivG2CoreTownId>> = {
  lingkou: 'lingkou',
  hewan: 'hewan',
  chengguan: 'chengguan',
  shiqiao: 'lingkou',
  nanpo: 'lingkou',
  dongdu: 'hewan',
  beigang: 'hewan',
  yunxi: 'lingkou',
  xinzhen: 'chengguan',
  fengqiao: 'chengguan',
};

function rebindFirmName(firmName: string, from: string, to: string): string {
  return firmName.startsWith(from) ? `${to}${firmName.slice(from.length)}` : firmName;
}

/**
 * The endowment blueprint of a member town. The three core towns return their published blueprint
 * unchanged, so old preset definitions keep the same bytes; an added ten-town member reuses its
 * archetype's firms and public posts with every firm name rebound to its own town name.
 */
export function civG2BlueprintFor(townId: CivG2TownId): TownBlueprint {
  const archetype = CIV_G2_TOWN_ARCHETYPES[townId];
  const base = CIV_G2_TOWN_BLUEPRINTS[archetype];
  if (base.townId === townId) return base;
  const name = civG2TownName(townId);
  return {
    ...base,
    townId,
    archetype,
    name,
    firms: base.firms.map((firm) => ({
      ...firm,
      name: rebindFirmName(firm.name, base.name, name),
    })),
  };
}
