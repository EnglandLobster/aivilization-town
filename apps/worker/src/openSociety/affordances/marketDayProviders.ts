/**
 * `market-calendar-v1` affordance provider and status lines.
 *
 * The town's calendar facts (lunar date, market day, next market day, festival and its demand
 * window) go into every place/app status block and the brief. On a market day, a resident standing
 * at a market place may take a temporary stall (`market.stall`): the fee goes to the treasury and
 * the pass lasts until the next town midnight. What to sell and at what price they decide in
 * 市集 with their own goods, using the ordinary counter/stall path.
 */
import {
  activeMarketStallAt,
  hasActiveMarketStall,
  marketCalendarScheduleOf,
  marketDayFactsAt,
} from '@aivilization/world';
import { yuanText } from '../units/humanUnits';
import type { AffordanceProvider, AffordanceContext } from './affordances';

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

function dayLengthOf(c: AffordanceContext): number {
  const calendar = c.manifest.worldPolicies['calendar'] as
    | { readonly dayLengthMs?: number }
    | undefined;
  return calendar?.dayLengthMs ?? c.manifest.rhythm?.dayLengthMs ?? 86_400_000;
}

function placeName(c: AffordanceContext, placeId: string): string {
  return c.state.world.locations[placeId]?.name ?? placeId;
}

const multiplierText = (bps: number) => `${Number((bps / 10_000).toFixed(2))} 倍`;

function goodsSummary(goods: readonly string[]): string {
  if (goods.length <= 4) return goods.join('、');
  return `${goods.slice(0, 4).join('、')}等${goods.length}样`;
}

/** Calendar/market/festival facts for the resident's current place or app status block. */
export function marketDayLines(c: AffordanceContext): string[] {
  const schedule = marketCalendarScheduleOf(c.manifest.townDefinition, c.state.world);
  if (schedule === undefined) return [];
  const now = c.state.world.clock.now;
  const dayLengthMs = dayLengthOf(c);
  const facts = marketDayFactsAt(schedule, now, dayLengthMs);
  if (facts === undefined) return [];
  const places = facts.marketPlaces.map((placeId) => placeName(c, placeId)).join('、');
  const placeWithId = facts.marketPlaces
    .map((placeId) => `${placeName(c, placeId)}（${placeId}）`)
    .join('、');
  const lines: string[] = [];
  const fee = yuanText(facts.stallFeeCents);
  if (facts.isMarketDay) {
    lines.push(
      `今天农历${facts.lunarText}（第 ${facts.dayNumber} 天，${facts.solarDate}），今天是集日（逢${schedule.rules.marketLunarDays.join('、')}）：${placeWithId}一带开临时摊位，摊位费 ${fee}/天入国库；往常集日约 ${facts.marketDayCrowd} 个四乡买家进镇（平日约 ${facts.usualDayCrowd} 个）。摆不摆、卖什么、定什么价由你定。`,
    );
  } else {
    const next = facts.nextMarketDay;
    lines.push(
      `今天农历${facts.lunarText}（第 ${facts.dayNumber} 天，${facts.solarDate}），今天不是集日${next === undefined ? '' : `；下次集日第 ${next.dayNumber} 天（${next.lunarText}，${next.daysUntil} 天后）`}：${places}一带临时摊位，摊位费 ${fee}/天入国库；往常集日约 ${facts.marketDayCrowd} 个四乡买家进镇（平日约 ${facts.usualDayCrowd} 个）。`,
    );
  }
  const stall = activeMarketStallAt(c.state.world, c.actorId, now);
  if (stall !== undefined)
    lines.push(
      `你今天在${placeName(c, stall.placeId)}的临时摊位已开（${yuanText(stall.feeCents)}，摆到今天收摊）；要卖自己的货可在「市集」上架，定什么价由你定。`,
    );
  const active = facts.festival.active[0];
  if (active !== undefined) {
    const labels = active.categories
      .map((category) => `${category.label}（${goodsSummary(category.goods)}）`)
      .join('；');
    const when =
      active.phase === 'before'
        ? `距${active.name}还有 ${active.daysUntil} 天（${active.dateSolar}，农历${active.dateLunar}），节前需求约平时 ${multiplierText(active.demandMultiplierBps)}`
        : active.phase === 'day'
          ? `今天是${active.name}（${active.dateSolar}，农历${active.dateLunar}），节日需求约平时 ${multiplierText(active.demandMultiplierBps)}`
          : `${active.name}已过 ${-active.dayOffset} 天（${active.dateSolar}，农历${active.dateLunar}），节后需求约平时 ${multiplierText(active.demandMultiplierBps)}`;
    lines.push(
      `节令：${when}（往年这类花费每户约 ${yuanText(active.typicalHouseholdSpendCents)}）；按类别：${labels}。买不买、送不送由你定。`,
    );
  } else if (facts.festival.next !== undefined) {
    const next = facts.festival.next;
    const labels = next.categories
      .map((category) => `${category.label}（${goodsSummary(category.goods)}）`)
      .join('；');
    lines.push(
      `节令：下一个节日是${next.name}，第 ${facts.dayNumber + next.daysUntil} 天（${next.dateSolar}，农历${next.dateLunar}，${next.daysUntil} 天后）；习俗花费类别：${labels}；往年每户约 ${yuanText(next.typicalHouseholdSpendCents)}。买不买、送不送由你定。`,
    );
  }
  return lines;
}

function stallAffordance(c: AffordanceContext) {
  const schedule = marketCalendarScheduleOf(c.manifest.townDefinition, c.state.world);
  const agent = c.state.world.agents[c.actorId];
  if (schedule === undefined || agent === undefined) return [];
  const terms = schedule.rules;
  const here = agent.locationId;
  if (here === null || !terms.marketPlaces.includes(here)) return [];
  const now = c.state.world.clock.now;
  const facts = marketDayFactsAt(schedule, now, dayLengthOf(c));
  if (facts === undefined || !facts.isMarketDay) return [];
  if (hasActiveMarketStall(c.state.world, c.actorId, here, now)) return [];
  if (agent.balance < terms.stallFeeCents) return [];
  return [
    {
      identity: ['market-stall', here, facts.dayIndex],
      snapshot: [facts.dayIndex, terms.stallFeeCents],
      unitPriceCents: terms.stallFeeCents,
      label: `今日集日（${facts.lunarText}）：在${placeName(c, here)}摆临时摊位（交摊位费 ${yuanText(terms.stallFeeCents)} 入国库，摆到今天收摊；随后在「市集」把你自己的货摆上摊位，卖什么、定什么价由你定）`,
      call: () => feature('market.stall', { placeId: here }),
    },
  ];
}

export const marketDayProvider: AffordanceProvider = {
  id: 'market-day',
  here: stallAffordance,
  apps: {
    市集: stallAffordance,
  },
};
