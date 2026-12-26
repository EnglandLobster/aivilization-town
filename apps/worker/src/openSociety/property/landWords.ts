/** What ground goes for in a spot of the town, and why, as a resident reads it. */
import {
  comparedSpot,
  homeRentCents,
  landCents,
  landPricesOf,
  landUseOf,
  roomRentCents,
  spotOfParcel,
  spotOfPlace,
  type TownDefinition,
  type LandSpot,
  type LandUse,
  type PriceFactor,
  type Reached,
  type WorldProjection,
} from '@aivilization/world';
import { yuanText } from '../units/humanUnits';

const TENTHS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const NOT_FAR = 6;
const minutes = (n: number) => `走 ${Math.max(1, Math.round(n))} 分钟`;

/** What a thing about a spot is called where it makes it dearer, and where it makes it cheaper. */
function reasonText(factor: PriceFactor, dearer: boolean, spot: LandSpot, use: LandUse): string {
  const { minutes: away } = spot;
  const near = (kind: keyof typeof away, what: string) =>
    dearer
      ? away[kind] < 3
        ? `挨着${what}`
        : `离${what}近`
      : `离${what}远（${minutes(away[kind])}）`;
  switch (factor) {
    case 'market':
      return near('market', '集市');
    case 'school':
      return near('school', '学校');
    case 'clinic':
      return near('clinic', '卫生院');
    case 'shop':
      return dearer ? '买东西近' : `买东西远（${minutes(away.shop)}）`;
    case 'work':
      return use === 'home'
        ? dearer
          ? '离活计近'
          : `离活计远（${minutes(away.work)}）`
        : dearer
          ? '旁边有别的作坊店铺'
          : '附近没有别的作坊店铺';
    case 'gate':
      return dearer ? '离镇口近，进货方便' : `离镇口远（${minutes(away.gate)}），进货不便`;
    case 'passers':
      return dearer ? '路过的人多' : '路过的人少';
    case 'noise':
      return dearer ? '安静' : '门口人来车往，吵';
    case 'empty': {
      const what = { home: '房子', shop: '铺面', work: '作坊' }[use];
      return dearer
        ? use === 'home'
          ? '周围住满了'
          : `周围${what}都开着`
        : `周围空着没人要的${what}多`;
    }
    case 'dust':
      return dearer ? '离窑和矿远' : '靠近窑或矿，灰大';
    case 'narrow':
      return dearer ? '街面宽，货车进得来' : '街窄，货车不好进';
  }
}

/** 这里比镇上一般的贵三成：挨着集市，路过的人多；离学校远. */
export function spotText(w: WorldProjection, spot: LandSpot, use: LandUse): string {
  const compared = comparedSpot(w, spot, use);
  if (compared === undefined) return '';
  const { times, reasons } = compared;
  const tenths = Math.round((times - 1) * 10);
  const dearer = times >= 1;
  const how =
    tenths === 0
      ? '这里和镇上一般的差不多'
      : tenths >= 10
        ? `这里是镇上一般的 ${Math.round(times * 10) / 10} 倍`
        : `这里比镇上一般的${dearer ? '贵' : '便宜'}${TENTHS[Math.min(9, Math.abs(tenths))]}成`;
  const said = (up: boolean, most: number) =>
    reasons
      .filter(({ by }) => by > 0 === up)
      // A few minutes further than elsewhere in town is not far.
      .filter(
        ({ factor }) =>
          up || !(factor in spot.minutes) || spot.minutes[factor as Reached] >= NOT_FAR,
      )
      .slice(0, most)
      .map(({ factor }) => reasonText(factor, up, spot, use))
      .join('，');
  const parts = [said(dearer, 3), said(!dearer, tenths === 0 ? 1 : 2)].filter((one) => one !== '');
  return parts.length === 0 ? how : `${how}：${parts.join('；')}`;
}

/** The ground alone and a shop on it, by the square metre, with the reason. */
export type GoingPrice = {
  readonly why: string;
  readonly landCentsPerSqm: number;
  readonly shopRentCentsPerSqm: number;
};
export function goingAt(
  w: WorldProjection,
  spot: LandSpot | undefined,
  use: LandUse,
): GoingPrice | undefined {
  const prices = landPricesOf(w);
  if (prices === undefined || spot === undefined) return undefined;
  const hundred = 10_000;
  return {
    why: spotText(w, spot, use),
    landCentsPerSqm: Math.round(landCents(prices, spot, use, hundred) / hundred),
    shopRentCentsPerSqm: Math.round(roomRentCents(prices, spot, 'shop', hundred) / hundred),
  };
}
export const goingAtPlace = (w: WorldProjection, placeId: string, use: LandUse) =>
  goingAt(w, spotOfPlace(w, placeId), use);

/** What things go for beside a place somebody lets, for both sides of the deal; the price is theirs. */
export function rentsBeside(
  w: WorldProjection,
  definition: TownDefinition | undefined,
  placeId: string,
): string | undefined {
  const isHome = w.locations[placeId]?.kind === 'residence';
  const going = goingAtPlace(w, placeId, isHome ? 'home' : 'shop');
  const prices = landPricesOf(w);
  const usual = definition?.gen2?.settlement?.home.monthlyCents;
  if (going === undefined || prices === undefined) return undefined;
  const rent = !isHome
    ? `铺面每平米每月约 ${yuanText(going.shopRentCentsPerSqm)}`
    : usual === undefined
      ? undefined
      : `普通一套房每月约 ${yuanText(homeRentCents(prices, spotOfPlace(w, placeId)!, usual))}`;
  return rent === undefined ? undefined : `附近行情${rent}，${going.why}；价钱你们自己谈`;
}
/** The same for a property that is sold: what its ground goes for. */
export function landBeside(w: WorldProjection, parcelId: string, use: string): string | undefined {
  const going = goingAt(w, spotOfParcel(w, parcelId), landUseOf(use));
  return going === undefined
    ? undefined
    : `附近地价每平米约 ${yuanText(going.landCentsPerSqm)}（不含房子），${going.why}；价钱你们自己谈`;
}
