/**
 * What whoever runs a firm reads of its trade: first how it did of late and what that was down to
 * (`enterprise/firmWhy.ts`), then the things one by one, the money of those days, and the goods it
 * makes. Facts only: whether it pays to go on is for them to say.
 */
import {
  batchesToKept,
  firmBookOf,
  firmStockOf,
  firmTotals,
  goneToSomebody,
  keptOf,
  lastClosedDay,
  resolveFactoryLine,
  type WorldProjection,
} from '@aivilization/world';
import { customOfLate, customRows, firmWhy, type FirmWhy } from '../../enterprise/firmWhy';
import { nightCentsAt } from '../../settlement';
import { centsToYuan } from '../selfHeal';
import type { AiQueryInput } from './shared';

type Firm = WorldProjection['enterprises'][string];
const round = (value: number): number => Math.round(value * 100) / 100;

/** The goods a firm makes: its line's, and whatever else it made since yesterday. */
function goodsMade(w: WorldProjection, firm: Firm): readonly string[] {
  const book = firmBookOf(w, firm.enterpriseId);
  const line = resolveFactoryLine({ projection: w, enterprise: firm });
  return [
    ...new Set([
      ...(line?.kind === 'recipe' ? Object.keys(line.recipe.outputs) : []),
      ...Object.keys(book?.today.made ?? {}),
      ...Object.keys(lastClosedDay(book)?.made ?? {}),
    ]),
  ];
}

/** The money of the days the sentence is about: these add up to the profit. */
const moneyOf = ({ results }: FirmWhy) => ({
  days: results.days,
  profitYuan: centsToYuan(results.profitCents),
  soldYuan: centsToYuan(results.soldCents),
  goodsBoughtYuan: centsToYuan(-results.boughtCents),
  wagesYuan: centsToYuan(-results.wagesCents),
  machineWearYuan: centsToYuan(-results.wearCents),
  rentBillsTaxesYuan: centsToYuan(results.otherCents),
  stockWorthMoreYuan: centsToYuan(results.stockCents),
});

export function shopBooks(input: AiQueryInput, firm: Firm) {
  const { state } = input;
  const w = state.world;
  const book = firmBookOf(w, firm.enterpriseId);
  const why = firmWhy(input, firm);
  const closed = lastClosedDay(book);
  const goods = goodsMade(w, firm).map((commodity) => {
    const { warehouse, counter, spokenFor, underWay } = firmStockOf(w, firm, commodity);
    return {
      commodity,
      ...(closed === undefined
        ? {}
        : {
            madeYesterday: round(closed.made[commodity] ?? 0),
            soldOrTakenYesterday: round(goneToSomebody(closed, commodity)),
            spoiledYesterday: round(closed.spoiled[commodity] ?? 0),
          }),
      madeToday: round(book?.today.made[commodity] ?? 0),
      inStock: round(warehouse + counter),
      ...(spokenFor === 0 ? {} : { orderedByOtherTowns: spokenFor }),
      beingMade: round(underWay),
      targetStock: keptOf(firm, commodity),
      stillToMake: batchesToKept(w, firm, { [commodity]: 1 }),
    };
  });
  const custom = customRows(customOfLate(state, firm.enterpriseId));
  const now = firmTotals(firm);
  const dawn = book?.today.totals;
  const nights = input.manifest.townDefinition?.gen2?.settlement?.trade.builders;
  const isInn =
    nights !== undefined &&
    firm.placeId !== undefined &&
    w.locations[firm.placeId]?.kind === 'residence';
  return {
    ...(why === undefined
      ? {}
      : {
          howItWent: why.text,
          factors: why.factors.map(({ yuan, text }) => ({ yuan, text })),
          money: moneyOf(why),
        }),
    ...(dawn === undefined
      ? {}
      : {
          soldTodayYuan: centsToYuan(now.sold - dawn.sold),
          wagesTodayYuan: centsToYuan(now.wages - dawn.wages),
        }),
    ...(custom.length === 0 ? {} : { passersBy: custom }),
    ...(isInn
      ? {
          bedANightYuan: centsToYuan(nightCentsAt(w, firm.placeId!, nights.usualNightCents)),
          bedNote: `工地上的外来工人按这个价来住空着的床，一晚超过 ${centsToYuan(nights.nightCents)} 元他们就不住。改价：set_shop_policy(service_name="住宿", service_price_yuan=<一晚多少>)`,
        }
      : {}),
    ...(goods.length === 0 ? {} : { goodsWeMake: goods }),
  };
}
