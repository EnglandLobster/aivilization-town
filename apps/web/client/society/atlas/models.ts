import { postHouse, cardHouse } from './buildings/social';
import { worksite, newBuilding } from './buildings/projects';
import type { AtlasSite } from '@aivilization/observability';
import type { Miniatures } from './geometry';
import { seed } from './layout';
import { pine } from './buildings/architecture';
import { bank, clinic, gym, primary, secondary, townHall, vocational } from './buildings/civic';
import {
  appliances,
  barber,
  boutique,
  furniture,
  grocery,
  repair,
  supermarket,
  tailor,
} from './buildings/commerce';
import { farm, fishpond, mill, woodlot } from './buildings/countryside';
import {
  butcher,
  diningHall,
  market,
  noodles,
  oilPress,
  tavern,
  tea,
  tofu,
} from './buildings/food';
import { homes, inn } from './buildings/homes';
import {
  brickworks,
  passengerStation,
  freightStation,
  carpentry,
  cement,
  forge,
  materialsYard,
  power,
  waterWorks,
  textile,
  transport,
  warehouse,
} from './buildings/industry';

// Models return the top of the silhouette in local metres. A one-off model can replace
// any address here, including a later firm sharing another location's street address.
export type BuildingModel = (m: Miniatures, site: AtlasSite) => number;
const models = new Map<string, BuildingModel>([
  ['institution:bank', bank],
  [
    'place:county-gate',
    (m) => {
      pine(m, 0, 0, 8, true);
      return 9.5;
    },
  ],
  ['place:county-office', townHall],
  ['place:county-clinic', clinic],
  ['place:county-school', primary],
  ['place:county-middle', secondary],
  ['place:county-vocational', vocational],
  ['place:county-gym', gym],
  ['place:county-inn', inn],
  ['place:county-market', market],
  ['place:county-supermarket', supermarket],
  ['place:county-grocery', grocery],
  ['place:county-clothing', boutique],
  ['place:county-furniture', furniture],
  ['place:county-appliance', appliances],
  ['place:county-barber', barber],
  ['place:county-repair', repair],
  ['place:county-restaurant', diningHall],
  ['place:county-noodle-shop', noodles],
  ['place:county-teahouse', tea],
  ['place:county-tavern', tavern],
  ['place:county-mill', mill],
  ['place:county-tofu', tofu],
  ['place:county-slaughter', butcher],
  ['place:county-oil-press', oilPress],
  ['place:county-textile', textile],
  ['place:county-garment', tailor],
  ['place:county-brickworks', brickworks],
  ['place:county-cement', cement],
  ['place:county-carpentry', carpentry],
  ['place:county-hardware', forge],
  ['place:county-power', power],
  ['place:county-water', waterWorks],
  ['place:county-transport', transport],
  ['place:county-warehouse', warehouse],
  ['place:county-woodlot', woodlot],
  ['place:county-fishpond', fishpond],
  ['place:farm-fields', farm],
]);
homes.forEach((model, index) => models.set('place:county-home-' + (index + 1), model));

const recipes = new Map<string, BuildingModel>([
  ['grow-rice', farm],
  ['grow-wheat', farm],
  ['grow-vegetables', farm],
  ['grow-soy', farm],
  ['raise-pig', farm],
  ['raise-hens', farm],
  ['log-timber', woodlot],
  ['saw-lumber', carpentry],
  ['dig-sand', materialsYard],
  ['dig-clay', materialsYard],
  ['make-repair-supplies', materialsYard],
  ['mill-rice', mill],
  ['make-noodles', noodles],
  ['cook-table-meal', diningHall],
  ['make-shoes', tailor],
  ['make-detergent', warehouse],
  ['assemble-appliance', appliances],
  ['repair-tool', repair],
  ['cook-bowl-noodles', noodles],
  ['cook-cooked-food', diningHall],
  ['brew-tea', tea],
  ['pour-wine', tavern],
  ['press-oil', oilPress],
  ['make-tofu', tofu],
  ['slaughter-pig', butcher],
  ['mill-flour', mill],
  ['make-furniture', carpentry],
  ['make-clothes', tailor],
  ['fire-bricks', brickworks],
  ['make-cement', cement],
  ['forge-hardware', forge],
  ['generate-electricity', power],
  ['spin-cotton', textile],
  ['haul-freight', transport],
  ['repair-appliance', repair],
  ['court-hour', gym],
  ['lodge-night', inn],
  ['haircut', barber],
  ['class-hour', vocational],
]);
const trades = new Map<string, BuildingModel>([
  ['agriculture', farm],
  ['carpentry', carpentry],
  ['logistics', transport],
  ['textiles', textile],
  ['machinery', forge],
  ['energy', power],
  ['catering', diningHall],
  ['repair', repair],
  ['building-materials', brickworks],
  ['retail', grocery],
  ['education', vocational],
  ['healthcare', clinic],
  ['health', clinic],
  ['public-service', townHall],
  ['timber', woodlot],
  ['light-industry', warehouse],
  ['food-processing', mill],
  ['personal-service', barber],
]);
// Legacy observations and new buildings may have only a descriptive name and use.
// Name matching selects illustrative geometry only. It never sets the recorded business.
const signs: readonly [RegExp, BuildingModel][] = [
  [/驿站|快递/, postHouse],
  [/棋牌|麻将/, cardHouse],
  [/银行|bank/i, bank],
  [/供水站|自来水厂/, waterWorks],
  [/政府|市政|town hall/i, townHall],
  [/小学/, primary],
  [/中学/, secondary],
  [/职教|培训/, vocational],
  [/卫生院|医院|诊所/, clinic],
  [/旅馆|酒店|旅店|客栈/, inn],
  [/茶馆|茶室|茶楼/, tea],
  [/酒馆|酒吧|酒坊/, tavern],
  [/面馆|面店|面摊/, noodles],
  [/食堂|餐厅|饭店/, diningHall],
  [/豆腐|豆制品/, tofu],
  [/油坊|榨油/, oilPress],
  [/磨坊|面粉/, mill],
  [/肉铺|屠宰/, butcher],
  [/超市|商超/, supermarket],
  [/菜场|市场/, market],
  [/小卖部|杂货|日杂|便利店/, grocery],
  [/理发|美发/, barber],
  [/维修|修理/, repair],
  [/家电/, appliances],
  [/木工|木器|木匠/, carpentry],
  [/家具/, furniture],
  [/缝纫|裁缝|制衣|成衣作坊/, tailor],
  [/成衣|服饰|服装/, boutique],
  [/纺织|纺纱/, textile],
  [/水泥/, cement],
  [/砖|瓦窑/, brickworks],
  [/五金|锻造|铁匠/, forge],
  [/变电|发电/, power],
  [/仓库|仓储/, warehouse],
  [/运货|运输|物流/, transport],
  [/球馆|体育/, gym],
  [/林地|林场/, woodlot],
  [/鱼塘|渔场/, fishpond],
  [/农田|农场|种植/, farm],
];

export function buildingModel(
  site: AtlasSite,
  overrides: ReadonlyMap<string, BuildingModel> = models,
): BuildingModel {
  const exact = overrides.get(site.id) ?? models.get(site.id);
  if (exact) return exact;
  if (site.locationId?.endsWith(':passenger-station')) return passengerStation;
  if (site.locationId?.endsWith(':freight-station')) return freightStation;
  if (site.building?.status === 'under-construction') return worksite;
  if (site.firms.some((f) => f.industryTag === 'express-station')) return postHouse;
  if (site.firms.some((f) => /棋牌|麻将/.test(f.name))) return cardHouse;
  if (site.building?.uses?.length) return newBuilding;
  const firm = site.firms[0];
  const production = recipes.get(firm?.productionRecipeId ?? '');
  if (production) return production;
  for (const name of [site.name, firm?.name, firm?.occupation]) {
    const found = name && signs.find(([pattern]) => pattern.test(name));
    if (found) return found[1];
  }
  const trade = trades.get(firm?.industryTag ?? '');
  if (trade) return trade;
  switch (site.kind) {
    case 'residence':
      return homes[seed(site.id) % homes.length]!;
    case 'healthcare':
      return clinic;
    case 'education':
      return primary;
    case 'food':
      return diningHall;
    case 'production':
      return warehouse;
    case 'bank':
      return bank;
    case 'social':
      return gym;
    default:
      return grocery;
  }
}
export function buildSite(
  m: Miniatures,
  site: AtlasSite,
  overrides?: ReadonlyMap<string, BuildingModel>,
) {
  return buildingModel(site, overrides)(m, site);
}
