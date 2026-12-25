/**
 * The catalogue of house types as people read it: what each one is, what it comes to today and how
 * long it takes, and which of them a lot, a household and a purse have room for. Facts in the order
 * of their price; nobody is told which to take.
 */
import {
  houseFits,
  houseFloors,
  houseKind,
  houseSleeps,
  houseSpec,
  workRoomOn,
  type HouseKind,
  type HouseType,
  type LotSize,
} from '@aivilization/premises';
import type { QueryContext } from '../aiNative/queryContext';
import { buildCost, buildNeeds } from './buildCost';
import { houseTypesOf } from './houseTypes';

/** How many people at a site the days are told for. */
const HANDS = 4;

/** One type with what it comes to today; what has no price today has none here. */
export function houseTypeRows(c: QueryContext, types: readonly HouseType[]) {
  const definition = c.manifest.townDefinition;
  const specs = definition?.w2?.builtStock.specs ?? [];
  const perPerson = c.state.world.premises?.areaPerOccupant ?? 20;
  // Those of one size and structure cost the same: the looks are free.
  const costs = new Map<string, ReturnType<typeof costOf>>();
  const costOf = (type: HouseType) => {
    const needs = buildNeeds(c, houseSpec(type, specs)!, type.areaSqm);
    return { days: needs.workDays, cost: buildCost(c, needs) };
  };
  return types
    .map((type) => {
      const key = `${type.areaSqm}/${houseSpec(type, specs)?.specId ?? ''}`;
      const { days, cost } = costs.get(key) ?? costOf(type);
      costs.set(key, { days, cost });
      const works = workRoomOn(houseFloors(type), perPerson);
      return {
        houseType: type.houseTypeId,
        name: type.name,
        looks: type.looks,
        use: houseKind(type),
        sleeps: houseSleeps(type),
        ...(works > 0 ? { workplaces: works } : {}),
        areaSqm: type.areaSqm,
        floors: type.uses.length,
        groundWidthM: type.widthM,
        groundDepthM: type.depthM,
        totalYuan:
          cost === undefined ? null : Math.round((cost.materialCents + cost.wagesCents) / 100),
        materialYuan: cost === undefined ? null : Math.round(cost.materialCents / 100),
        wagesYuan: cost === undefined ? null : Math.round(cost.wagesCents / 100),
        personDays: Math.round(days),
        daysToBuild: Math.ceil(days / HANDS),
      };
    })
    .sort((a, b) => (a.totalYuan ?? Infinity) - (b.totalYuan ?? Infinity));
}
export type HouseTypeRow = ReturnType<typeof houseTypeRows>[number];

export type HouseWish = {
  readonly people?: number | undefined;
  readonly budgetYuan?: number | undefined;
  readonly use?: HouseKind | undefined;
  readonly lot?: LotSize | undefined;
  readonly parcelId?: string | undefined;
};
/** Three sizes in three looks. */
const AT_ONCE = 9;

/** One type in one line: its ID, what it is, what it comes to and how long it takes. */
const rowText = (row: HouseTypeRow, cashYuan: number): string =>
  [
    `${row.houseType}「${row.name}」${row.looks}`,
    [
      row.sleeps > 0 ? `住 ${row.sleeps} 人` : '不住人',
      ...(row.workplaces === undefined ? [] : [`做工 ${row.workplaces} 人`]),
      `${row.areaSqm}㎡`,
      `${row.floors} 层`,
      `占地宽 ${row.groundWidthM} 深 ${row.groundDepthM} 米`,
    ].join('，'),
    row.totalYuan === null
      ? '有的料现在买不到，算不出总价'
      : `总价 ${row.totalYuan} 元（料 ${row.materialYuan}，工钱 ${row.wagesYuan}）${row.totalYuan > cashYuan ? `，比你手里的多 ${row.totalYuan - cashYuan} 元` : ''}`,
    `${HANDS} 个熟手约 ${row.daysToBuild} 天盖好`,
  ].join('；');

/** One type and whether its price is in this person's hands. */
export const houseLine = (c: QueryContext, type: HouseType): string =>
  rowText(houseTypeRows(c, [type])[0]!, cashOf(c));
const cashOf = (c: QueryContext): number =>
  Math.floor((c.state.world.agents[c.actorId]?.balance ?? 0) / 100);

/** What there is for so many people and so much money, on this lot; and what stands in the way. */
export function housesFor(c: QueryContext, wish: HouseWish): readonly string[] {
  const { people, budgetYuan, lot } = wish;
  const use = wish.use ?? 'home';
  const cashYuan = cashOf(c);
  const all = houseTypesOf(c.manifest.townDefinition).filter((type) => houseKind(type) === use);
  const fitting = lot === undefined ? all : all.filter((type) => houseFits(type, lot));
  const rows = houseTypeRows(c, fitting);
  const sleepsAll = rows.filter((row) => people === undefined || row.sleeps >= people);
  const paid = (row: HouseTypeRow) =>
    budgetYuan === undefined || (row.totalYuan !== null && row.totalYuan <= budgetYuan);
  const suits = sleepsAll.filter(paid);
  const shown = (suits.length > 0 ? suits : sleepsAll.length > 0 ? sleepsAll : rows).slice(
    0,
    AT_ONCE,
  );
  const lines: string[] = [];
  if (fitting.length === 0)
    lines.push(
      lot === undefined
        ? '本镇没有这一类的房型'
        : `这块地宽 ${lot.widthM} 米、深 ${lot.depthM} 米，这一类的房型没有一种放得下`,
    );
  else if (suits.length === 0) {
    const most = Math.max(...rows.map(({ sleeps }) => sleeps));
    if (sleepsAll.length === 0)
      lines.push(`没有住得下 ${people} 人的，最多的住 ${most} 人；下面是最便宜的几种`);
    else
      lines.push(
        `${people === undefined ? '' : `住得下 ${people} 人的里，`}没有不超过 ${budgetYuan} 元的，最便宜的要 ${sleepsAll[0]!.totalYuan ?? '?'} 元`,
      );
  }
  const left = rows.length - shown.length;
  lines.push(
    ...shown.map((row) => rowText(row, cashYuan)),
    `总价是今天的料钱加工钱，不含地价；生手盖得更久。你手里现有 ${cashYuan} 元`,
    ...(left > 0
      ? [
          `同类里${lot === undefined ? '' : '放得下的'}还有 ${left} 种，全部见 query_table(topic="property", filter="房型")`,
        ]
      : []),
    ...(wish.use === undefined
      ? ['上面是住房。铺面、下店上住、作坊写 building_use="shop"、"shop-home"、"workshop"']
      : []),
    ...(shown.length > 0
      ? [
          `挑定了就向镇上申请许可（要先有地）：build_on_land(action="permit_apply", parcel_id="${wish.parcelId ?? '<地块ID>'}", house_type="<上面的房型ID>")`,
        ]
      : []),
  );
  return lines;
}
