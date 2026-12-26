import type { AtlasHouse, AtlasSite } from '@aivilization/observability';

/**
 * What stands in the town: footprint in metres, storeys and what each building is for. The models
 * in the asset directory carry the same ids and keep to the footprint.
 */
/** What a town is built like: a European winter town, a water town of Jiangnan, a Japanese one in the snow. */
export type Style = 'eu' | 'cn' | 'jp';
export type Building = {
  readonly id: string;
  readonly w: number;
  readonly d: number;
  readonly floors: number;
  /** Which recorded addresses it can stand for: place ids, recipes, industries. */
  readonly kinds?: readonly string[];
  readonly variants: number;
  /** `row` abuts its neighbours, `corner` turns a street, `yard` lies behind the others. */
  readonly role?: 'row' | 'corner' | 'block' | 'house' | 'landmark' | 'works' | 'yard';
};

const b = (
  id: string,
  w: number,
  d: number,
  floors: number,
  variants: number,
  role?: Building['role'],
  ...kinds: string[]
): Building => ({ id, w, d, floors, variants, ...(role ? { role } : {}), kinds });

const european: readonly Building[] = [
  b('row-a', 8, 11, 3, 3, 'row'),
  b('row-b', 7, 11, 4, 3, 'row'),
  b('row-c', 9, 12, 4, 3, 'row'),
  b('row-d', 7, 12, 4, 4, 'row'),
  b('cafe', 10, 11, 3, 2, 'row'),
  b('bakery', 9, 11, 3, 2, 'row'),
  b('flower-book', 14, 11, 3, 2, 'row'),
  b('row-e', 8, 12, 4, 3, 'row'),
  b('row-f', 6, 11, 5, 3, 'row'),
  b('row-g', 12, 12, 4, 3, 'row'),
  b('tenement-b', 14, 16, 7, 4, 'row'),
  b('row-h', 6, 11, 5, 4, 'row'),
  b('corner-b', 13, 13, 5, 2, 'corner'),
  b('corner-a', 13, 13, 5, 2, 'corner'),
  b('apartment-c', 20, 20, 6, 2, 'corner'),
  b('apartment-a', 18, 13, 5, 3, 'block'),
  b('apartment-b', 20, 14, 7, 3, 'block'),
  b('office-a', 20, 15, 6, 2, 'block'),
  b('office-b', 22, 18, 9, 2, 'block'),
  b('apartment-d', 22, 16, 8, 2, 'block'),
  b('apartment-e', 30, 12, 6, 3, 'block'),
  b('office-c', 20, 20, 8, 2, 'block'),
  b('mixed-a', 24, 16, 4, 2, 'block'),
  b('grand-block', 36, 30, 6, 2, 'block'),
  b('block-a', 34, 30, 5, 2, 'block'),
  b('block-b', 38, 30, 4, 2, 'block'),
  b('villa', 14, 13, 2, 2, 'house'),
  b('home-1', 11, 11, 2, 3, 'house', 'residence', 'county-home'),
  b('home-2', 14, 14, 2, 3, 'house', 'residence', 'county-home'),
  b('home-3', 15, 11, 3, 3, 'house', 'residence', 'county-home'),
  b('home-4', 16, 12, 4, 2, 'house', 'residence', 'county-home'),
  b('department-store', 26, 20, 5, 1, 'landmark'),
  b('church', 18, 34, 1, 1, 'landmark'),
  b('chapel', 9, 14, 1, 1, 'landmark'),
  b('hotel-grand', 30, 20, 7, 1, 'landmark'),
  b('theatre', 24, 28, 3, 1, 'landmark'),
  b('library', 24, 18, 3, 1, 'landmark'),
  b('arcade', 30, 14, 3, 1, 'landmark'),
  b('railway-station', 50, 24, 2, 1, 'landmark'),
  b('fire-station', 20, 16, 2, 1, 'landmark'),
  b('police', 18, 14, 3, 1, 'landmark'),
  b('parking', 26, 20, 4, 1, 'landmark'),
  b('water-tower', 10, 10, 6, 1, 'landmark'),
  b('city-gate', 20, 10, 4, 1, 'landmark'),
  b('yard-house', 9, 8, 2, 4, 'yard'),
  b('yard-workshop', 14, 8, 2, 3, 'yard'),
  b('garage-row', 18, 6, 1, 2, 'yard'),
  b('yard-shed', 5, 4, 1, 3, 'yard'),
  b('yard-garden', 14, 12, 1, 2, 'yard'),
  b('playground', 14, 12, 1, 1, 'yard'),
  b('opera-arcade', 34, 26, 4, 1, 'landmark'),
  b('clock-gate', 14, 10, 6, 1, 'landmark'),
  b('mine-headframe', 20, 18, 4, 1, 'landmark'),
  b('spoil-heap', 26, 20, 1, 1, 'landmark'),
  b('ore-plant', 28, 20, 5, 1, 'landmark'),
  b('depot', 30, 18, 1, 1, 'landmark'),
  b('kiosk-cafe', 10, 8, 1, 2, 'landmark'),
  b('cinema', 18, 22, 3, 1, 'landmark'),
  b('monument', 6, 6, 4, 1, 'landmark'),
  b('flower-kiosk', 4, 4, 1, 1, 'landmark'),
  b('timber-yard', 24, 16, 1, 1, 'landmark'),
  b('school-hall', 20, 26, 2, 1, 'landmark'),
  b('hospital-big', 34, 20, 5, 1, 'landmark'),
  b('farmhouse', 26, 22, 2, 3, 'works'),
  b('cottage', 9, 9, 1, 4, 'works'),
  b('greenhouse', 24, 12, 1, 1, 'works'),
  b('barn', 16, 12, 1, 2, 'works'),
  b('town-hall', 24, 18, 3, 1, undefined, 'county-office', 'public-service'),
  b('noodles', 12, 10, 3, 1, undefined, 'county-noodle-shop', 'make-noodles', 'cook-bowl-noodles'),
  b('supermarket', 22, 16, 2, 1, undefined, 'county-supermarket'),
  b('bus-station', 28, 20, 1, 1, undefined, 'passenger-station'),
  b('market', 26, 20, 1, 1, undefined, 'county-market'),
  b('clinic', 22, 16, 3, 1, undefined, 'county-clinic', 'healthcare', 'health'),
  b('primary-school', 28, 18, 2, 1, undefined, 'county-school'),
  b('middle-school', 30, 18, 3, 1, undefined, 'county-middle'),
  b('vocational', 24, 16, 2, 1, undefined, 'county-vocational', 'class-hour', 'education'),
  b('bank', 15, 13, 3, 1, undefined, 'institution:bank', 'bank'),
  b('gym', 26, 20, 1, 1, undefined, 'county-gym', 'court-hour'),
  b('inn', 16, 14, 4, 1, undefined, 'county-inn', 'lodge-night'),
  b('grocery', 9, 9, 2, 1, undefined, 'county-grocery', 'retail'),
  b('boutique', 10, 11, 3, 1, undefined, 'county-clothing'),
  b('furniture-shop', 15, 12, 2, 1, undefined, 'county-furniture'),
  b('appliance-shop', 13, 11, 2, 1, undefined, 'county-appliance', 'assemble-appliance'),
  b('barber', 8, 9, 2, 1, undefined, 'county-barber', 'haircut', 'personal-service'),
  b(
    'repair-shop',
    10,
    10,
    1,
    1,
    undefined,
    'county-repair',
    'repair-tool',
    'repair-appliance',
    'repair',
  ),
  b(
    'canteen',
    18,
    14,
    2,
    1,
    undefined,
    'county-restaurant',
    'cook-table-meal',
    'cook-cooked-food',
    'catering',
  ),
  b('teahouse', 12, 11, 2, 1, undefined, 'county-teahouse', 'brew-tea'),
  b('tavern', 12, 12, 3, 1, undefined, 'county-tavern', 'pour-wine'),
  b('mill', 14, 13, 3, 1, undefined, 'county-mill', 'mill-rice', 'mill-flour', 'food-processing'),
  b('tofu', 10, 10, 2, 1, undefined, 'county-tofu', 'make-tofu'),
  b('butcher', 13, 12, 2, 1, undefined, 'county-slaughter', 'slaughter-pig'),
  b('oil-press', 12, 12, 2, 1, undefined, 'county-oil-press', 'press-oil'),
  b('textile', 30, 20, 3, 1, undefined, 'county-textile', 'spin-cotton', 'textiles'),
  b(
    'tailor',
    13,
    11,
    2,
    1,
    undefined,
    'county-garment',
    'county-shoe-works',
    'make-clothes',
    'make-shoes',
  ),
  b(
    'brickworks',
    28,
    22,
    1,
    1,
    undefined,
    'county-brickworks',
    'fire-bricks',
    'building-materials',
  ),
  b('cement', 30, 24, 3, 1, undefined, 'county-cement', 'make-cement'),
  b(
    'carpentry',
    16,
    14,
    1,
    1,
    undefined,
    'county-carpentry',
    'county-sawmill',
    'make-furniture',
    'saw-lumber',
    'carpentry',
  ),
  b('hardware', 13, 12, 1, 1, undefined, 'county-hardware', 'forge-hardware', 'machinery'),
  b('power', 22, 18, 1, 1, undefined, 'county-power', 'generate-electricity', 'energy'),
  b('waterworks', 22, 18, 2, 1, undefined, 'county-water'),
  b('transport', 24, 18, 1, 1, undefined, 'county-transport', 'haul-freight', 'logistics'),
  b('warehouse', 24, 16, 2, 1, undefined, 'county-warehouse', 'make-detergent', 'light-industry'),
  b('freight-station', 28, 18, 1, 1, undefined, 'freight-station'),
  b(
    'woodlot',
    26,
    22,
    1,
    1,
    undefined,
    'county-woodlot',
    'county-timber-yard',
    'log-timber',
    'timber',
  ),
  b('fishpond', 28, 22, 1, 1, undefined, 'county-fishpond'),
  b(
    'farm',
    30,
    26,
    2,
    1,
    undefined,
    'farm-fields',
    'grow-rice',
    'grow-wheat',
    'grow-vegetables',
    'grow-soy',
    'raise-pig',
    'raise-hens',
    'agriculture',
  ),
  b(
    'sand-yard',
    24,
    20,
    1,
    1,
    undefined,
    'county-sand-pit',
    'dig-sand',
    'dig-clay',
    'make-repair-supplies',
  ),
  b('post-house', 11, 10, 1, 1, undefined, 'express-station'),
  b('card-house', 10, 10, 2, 1, undefined, 'card-house'),
  b('new-building', 14, 12, 3, 3),
  b('worksite', 16, 14, 3, 3),
];

/** Every trade of the record has its own building in every style, on the same ground. */
const trades = european.filter((one) => !one.role && !/^(?:new-building|worksite)$/u.test(one.id));
const abroad = (style: 'cn' | 'jp') => [
  ...trades.map((one) => ({ ...one, id: `${style}-${one.id}`, floors: Math.min(3, one.floors) })),
  b(style + '-new-building', 14, 12, 3, 2),
  b(style + '-worksite', 16, 14, 3, 3),
];
const buildings: readonly Building[] = [
  ...european,
  ...abroad('cn'),
  b('cn-row-a', 7, 12, 2, 4, 'row'),
  b('cn-row-b', 8, 11, 2, 4, 'row'),
  b('cn-row-c', 10, 12, 3, 3, 'row'),
  b('cn-shop-row', 24, 11, 2, 3, 'row'),
  b('cn-row-d', 7, 12, 2, 4, 'row'),
  b('cn-row-e', 10, 12, 2, 3, 'row'),
  b('cn-corner', 11, 11, 3, 2, 'corner'),
  b('cn-home-c', 13, 16, 2, 3, 'house', 'residence'),
  b('cn-home-a', 13, 14, 2, 4, 'house', 'residence'),
  b('cn-home-b', 11, 11, 3, 3, 'house', 'residence'),
  b('cn-yard-house', 8, 7, 1, 3, 'yard'),
  b('cn-apartment', 22, 13, 4, 2, 'block'),
  b('cn-garden', 26, 24, 1, 1, 'landmark'),
  b('cn-temple', 24, 30, 2, 1, 'landmark'),
  b('cn-pagoda', 12, 12, 7, 1, 'landmark'),
  b('cn-opera-stage', 14, 12, 2, 1, 'landmark'),
  b('cn-paifang', 12, 4, 1, 2, 'landmark'),
  b('cn-ancestral', 18, 26, 1, 1, 'landmark'),
  ...abroad('jp'),
  b('jp-row-a', 8, 12, 2, 4, 'row'),
  b('jp-row-b', 9, 12, 2, 3, 'row'),
  b('jp-row-c', 9, 12, 3, 3, 'row'),
  b('jp-home-c', 12, 12, 2, 3, 'house', 'residence'),
  b('jp-fire-tower', 4, 4, 1, 1, 'landmark'),
  b('jp-gassho', 13, 16, 3, 3, 'house', 'residence'),
  b('jp-home-a', 12, 12, 2, 4, 'house', 'residence'),
  b('jp-home-b', 10, 11, 2, 3, 'house', 'residence'),
  b('jp-yard-house', 7, 6, 1, 3, 'yard'),
  b('jp-apartment', 22, 11, 3, 2, 'block'),
  b('jp-ryokan', 34, 24, 4, 1, 'landmark'),
  b('jp-bathhouse', 18, 16, 2, 1, 'landmark'),
  b('jp-onsen-pool', 16, 12, 1, 2, 'landmark'),
  b('jp-shrine', 20, 26, 1, 1, 'landmark'),
  b('jp-pagoda', 11, 11, 5, 1, 'landmark'),
  b('jp-ropeway-station', 18, 14, 2, 1, 'landmark'),
  b('jp-railway-station', 40, 16, 1, 1, 'landmark'),
];

const byId = new Map(buildings.map((one) => [one.id, one]));
export const building = (id: string): Building => byId.get(id)!;
const byKind = new Map<string, string>();
for (const one of european)
  for (const kind of one.kinds ?? []) if (!byKind.has(kind)) byKind.set(kind, one.id);
/** The building of a trade as this style builds it. */
export const styled = (style: Style, id: string) =>
  building(style === 'eu' ? id : `${style}-${id}`);
const homes: Record<Style, readonly string[]> = {
  eu: ['home-1', 'home-2', 'home-3', 'home-4'],
  cn: ['cn-home-a', 'cn-home-b'],
  jp: ['jp-home-a', 'jp-gassho', 'jp-home-b'],
};

/** An ordinary house, by the name of its model; what is known of its kind is in the list above. */
export function houseBuilding(house: Pick<AtlasHouse, 'model' | 'widthM' | 'depthM' | 'floors'>) {
  const { role } = byId.get(house.model.replace(/-v\d+$/u, '')) ?? {};
  return b(house.model, house.widthM, house.depthM, house.floors, 1, role ?? 'house');
}

/** A place's own trade, from its id: what the town was founded with there. */
export function buildingOfPlace(style: Style, locationId: string): Building | undefined {
  if (/county-home-\d+$/u.test(locationId)) {
    const n = Number(/\d+$/u.exec(locationId)![0]);
    return building(homes[style][(n - 1) % homes[style].length]!);
  }
  const id =
    byKind.get(locationId.slice(locationId.lastIndexOf(':') + 1)) ?? byKind.get(locationId);
  return id ? styled(style, id) : undefined;
}

/** Names choose what a building looks like, never what the record says it is. */
const signs: readonly [RegExp, string][] = [
  [/驿站|快递/u, 'post-house'],
  [/棋牌|麻将/u, 'card-house'],
  [/银行/u, 'bank'],
  [/供水站|自来水厂/u, 'waterworks'],
  [/客运站|汽车站/u, 'bus-station'],
  [/货运站/u, 'freight-station'],
  [/政府|市政/u, 'town-hall'],
  [/小学/u, 'primary-school'],
  [/中学/u, 'middle-school'],
  [/职教|培训/u, 'vocational'],
  [/卫生院|医院|诊所/u, 'clinic'],
  [/旅馆|酒店|旅店|客栈/u, 'inn'],
  [/茶/u, 'teahouse'],
  [/酒/u, 'tavern'],
  [/面馆|面店|面摊/u, 'noodles'],
  [/食堂|餐厅|饭/u, 'canteen'],
  [/豆腐|豆制品/u, 'tofu'],
  [/油坊|榨油/u, 'oil-press'],
  [/磨坊|面粉/u, 'mill'],
  [/肉铺|屠宰/u, 'butcher'],
  [/超市|商超/u, 'supermarket'],
  [/菜场|市场/u, 'market'],
  [/小卖部|杂货|日杂|便利店/u, 'grocery'],
  [/理发|美发/u, 'barber'],
  [/维修|修理/u, 'repair-shop'],
  [/家电/u, 'appliance-shop'],
  [/木工|木器|木匠/u, 'carpentry'],
  [/家具/u, 'furniture-shop'],
  [/缝纫|裁缝|制衣|成衣作坊/u, 'tailor'],
  [/成衣|服饰|服装/u, 'boutique'],
  [/纺织|纺纱/u, 'textile'],
  [/水泥/u, 'cement'],
  [/砖|瓦窑/u, 'brickworks'],
  [/五金|锻造|铁匠/u, 'hardware'],
  [/变电|发电/u, 'power'],
  [/仓库|仓储/u, 'warehouse'],
  [/运货|运输|物流/u, 'transport'],
  [/球馆|体育/u, 'gym'],
  [/林地|林场/u, 'woodlot'],
  [/鱼塘|渔场/u, 'fishpond'],
  [/农田|农场|种植/u, 'farm'],
];

/** The look of what a parcel carries: what is built there, then who trades there. */
export function buildingOfSite(style: Style, site: AtlasSite): Building {
  if (site.building?.status === 'under-construction') return styled(style, 'worksite');
  // Built from the town's catalogue: the model has the name of the type, whoever trades in it.
  const type = site.building?.houseType;
  if (type) {
    // It was chosen to fit its lot and is as large as it was made.
    return b(type.id, 1, 1, site.building.floors ?? 1, 1);
  }
  const firm = site.firms.find((f) => f.status === 'active');
  for (const kind of [firm?.productionRecipeId, firm?.industryTag]) {
    const found = kind && byKind.get(kind);
    if (found) return styled(style, found);
  }
  for (const name of [firm?.name, firm?.occupation, site.name]) {
    const found = name && signs.find(([pattern]) => pattern.test(name));
    if (found) return styled(style, found[1]);
  }
  return site.kind === 'residence' ? building(homes[style][0]!) : styled(style, 'new-building');
}
