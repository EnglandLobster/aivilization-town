/**
 * `outsider-flow-v1`: one generic outside-buyer flow for the town.
 *
 * An outside visit says: when, where (optional places), how many outside buyers come, what they
 * want (commodity wants with a price ceiling; later presets may derive these from use-space
 * requirements), and which external account funds them. Existing sources are presets of this one
 * shape:
 * - `road-passers-by`: people on the road stopping at meal times (`gen2.passersBy`);
 * - `seasonal-visitors`: staying visitors (`w2.visitors`) folded into the same meal visits;
 * - `market-day`: the lunar market-day crowd, a multiple of the ordinary-day flow (`market.*` rules);
 * - `festival-window`: the customary demand around a festival (`gen2.marketCalendar.festivals`);
 * - `port-export`: the outside port's daily export depth (`w1.port.goods`) is listed as a preset
 *   for outside demand; its settlement stays the existing port path.
 * Another mechanism (online buyers, etc.) can append visits of the same shape through `extra`.
 */
import {
  allocateBuyersByShare,
  festivalFactsOnDayIndex,
  isMarketDayIndex,
  townClockMinuteAt,
  type MarketCalendarSchedule,
} from './marketCalendar';
import type { PassersByTerms } from './gen2Terms';
import type { TownDefinition } from './townDefinition';

export const OUTSIDER_FLOW_VERSION = 'outsider-flow-v1';
export const OUTSIDER_FLOW_ACCOUNT = 'external:passers-by';
export type OutsiderFlowSource =
  | 'road-passers-by'
  | 'seasonal-visitors'
  | 'market-day'
  | 'festival-window'
  | 'port-export'
  | 'online-buyers';

export type OutsiderFlowWant = {
  readonly commodity: string;
  readonly maxUnitPriceCents: number;
};

export type OutsiderFlowDemand = {
  readonly buyers: number;
  readonly wants: readonly OutsiderFlowWant[];
  readonly categoryId?: string;
};

export type OutsiderFlowVisit = {
  readonly id: string;
  readonly source: OutsiderFlowSource;
  readonly at: number;
  readonly dayIndex: number;
  readonly account: string;
  readonly demands: readonly OutsiderFlowDemand[];
  readonly placeIds?: readonly string[];
  readonly marketDay?: true;
  readonly festivalId?: string;
  readonly demandMultiplierBps?: number;
};

const minuteOf = (at: string) => Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));

function stayingVisitorsAt(definition: TownDefinition | undefined, at: number): number {
  return (definition?.w2?.visitors ?? []).filter(
    (visitor) => visitor.arrivesAt <= at && at < visitor.leavesAt,
  ).length;
}

function mealWants(meal: PassersByTerms['meals'][number]): readonly OutsiderFlowWant[] {
  return meal.menu.map((dish) => ({
    commodity: dish.commodity,
    maxUnitPriceCents: dish.maxUnitPrice,
  }));
}

/** Every outside visit scheduled in `(from, to]`, in chronological order. */
export function outsiderFlowVisits(input: {
  readonly definition: TownDefinition | undefined;
  readonly schedule?: MarketCalendarSchedule;
  readonly from: number;
  readonly to: number;
  readonly dayMs: number;
  /** Extension hook: other presets append visits of the same shape. */
  readonly extra?: readonly OutsiderFlowVisit[];
}): readonly OutsiderFlowVisit[] {
  if (!(input.to > input.from)) return [];
  const { definition, schedule, dayMs } = input;
  const out: OutsiderFlowVisit[] = [...(input.extra ?? [])];
  const firstDay = Math.floor(Math.max(0, input.from) / dayMs);
  const lastDay = Math.floor(input.to / dayMs);
  const passersBy = definition?.gen2?.passersBy;
  for (let day = firstDay; day <= lastDay; day += 1) {
    if (passersBy !== undefined) {
      for (const meal of passersBy.meals) {
        const at = day * dayMs + Math.round((minuteOf(meal.at) / 1440) * dayMs);
        if (!(at > input.from && at <= input.to)) continue;
        const staying = meal.visitors === true ? stayingVisitorsAt(definition, at) : 0;
        const road = meal.diners;
        const buyers = road + staying;
        if (buyers <= 0) continue;
        out.push({
          id: `passers-by:${at}:${meal.at}`,
          source: road > 0 ? 'road-passers-by' : 'seasonal-visitors',
          at,
          dayIndex: day,
          account: OUTSIDER_FLOW_ACCOUNT,
          demands: [{ buyers, wants: mealWants(meal) }],
        });
      }
    }
    if (schedule !== undefined) {
      if (isMarketDayIndex(schedule, day)) {
        const at = townClockMinuteAt(schedule.terms.marketTime, day, dayMs);
        if (at !== undefined && at > input.from && at <= input.to) {
          const buyers = schedule.rules.marketDayCrowd;
          if (buyers > 0)
            out.push({
              id: `market-day:${at}`,
              source: 'market-day',
              at,
              dayIndex: day,
              account: OUTSIDER_FLOW_ACCOUNT,
              demands: [{ buyers, wants: schedule.terms.marketGoods }],
              placeIds: schedule.rules.marketPlaces,
              marketDay: true,
            });
        }
      }
      const active = festivalFactsOnDayIndex(schedule.terms, day).active;
      for (const state of active) {
        if (state.shoppersPerDay <= 0) continue;
        const at = townClockMinuteAt(schedule.terms.festivalTime, day, dayMs);
        if (at === undefined || !(at > input.from && at <= input.to)) continue;
        const festival = schedule.terms.festivals.find((entry) => entry.id === state.festivalId);
        if (festival === undefined) continue;
        const allocation = allocateBuyersByShare(state.shoppersPerDay, state.categories);
        const demands = allocation.flatMap((entry) => {
          const category = festival.categories.find((candidate) => candidate.id === entry.id);
          return category === undefined || entry.buyers <= 0
            ? []
            : [
                {
                  buyers: entry.buyers,
                  wants: category.goods,
                  categoryId: category.id,
                },
              ];
        });
        if (demands.length === 0) continue;
        out.push({
          id: `festival:${festival.id}:${at}`,
          source: 'festival-window',
          at,
          dayIndex: day,
          account: OUTSIDER_FLOW_ACCOUNT,
          demands,
          festivalId: festival.id,
          demandMultiplierBps: state.demandMultiplierBps,
        });
      }
    }
  }
  return out.sort(
    (a, b) =>
      a.at - b.at ||
      (a.source === b.source ? 0 : a.source < b.source ? -1 : 1) ||
      a.id.localeCompare(b.id, 'en'),
  );
}

/** Which outside-flow presets this town definition configures (facts for interfaces/tests). */
export function outsiderFlowPresets(
  definition: TownDefinition | undefined,
  schedule?: MarketCalendarSchedule,
): readonly { readonly source: OutsiderFlowSource; readonly configured: boolean }[] {
  const portDepth = (definition?.w1?.port.goods ?? []).some((good) => good.dailyExportDepth > 0);
  return [
    { source: 'road-passers-by', configured: definition?.gen2?.passersBy !== undefined },
    {
      source: 'seasonal-visitors',
      configured: (definition?.w2?.visitors ?? []).length > 0,
    },
    { source: 'market-day', configured: schedule !== undefined },
    { source: 'festival-window', configured: (schedule?.terms.festivals.length ?? 0) > 0 },
    { source: 'port-export', configured: portDepth },
    { source: 'online-buyers', configured: false },
  ];
}
