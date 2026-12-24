import type { SocietyMarketDay, SocietyMarketDayFestival } from '@aivilization/observability';
import {
  marketCalendarScheduleOf,
  marketCrowdAt,
  marketDayFactsAt,
  readMarketDayState,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';

function festivalView(
  festival: NonNullable<ReturnType<typeof marketDayFactsAt>>['festival']['active'][number],
): SocietyMarketDayFestival {
  return {
    festivalId: festival.festivalId,
    name: festival.name,
    phase: festival.phase,
    dateSolar: festival.dateSolar,
    dateLunar: festival.dateLunar,
    daysUntil: festival.daysUntil,
    dayOffset: festival.dayOffset,
    demandMultiplierBps: festival.demandMultiplierBps,
    shoppersPerDay: festival.shoppersPerDay,
    typicalHouseholdSpendCents: festival.typicalHouseholdSpendCents,
    categories: festival.categories,
  };
}

/** Fishbowl read-only market-day facts from the definition's terms and committed facts. */
export function observationMarketDay(
  definition: TownDefinition | undefined,
  world: WorldProjection,
  at: number,
  dayLengthMs: number,
): SocietyMarketDay | undefined {
  const schedule = marketCalendarScheduleOf(definition, world);
  if (schedule === undefined) return undefined;
  const facts = marketDayFactsAt(schedule, at, dayLengthMs);
  if (facts === undefined) return undefined;
  const crowd = marketCrowdAt(world, facts.dayIndex);
  const stalls = readMarketDayState(world)?.stalls ?? {};
  const active = Object.values(stalls).filter(
    (stall) => stall.openedAt <= at && at < stall.validUntil,
  );
  return {
    dayIndex: facts.dayIndex,
    dayNumber: facts.dayNumber,
    solarDate: facts.solarDate,
    lunarText: facts.lunarText,
    isMarketDay: facts.isMarketDay,
    marketPlaces: facts.marketPlaces,
    stallFeeCents: facts.stallFeeCents,
    usualDayCrowd: facts.usualDayCrowd,
    marketDayCrowd: facts.marketDayCrowd,
    openStalls: active.length,
    stallPlaces: active.map((s) => s.placeId),
    ...(facts.nextMarketDays[0] === undefined ? {} : { nextMarketDay: facts.nextMarketDays[0] }),
    crowd,
    ...(facts.festival.active[0] === undefined
      ? {}
      : { festival: festivalView(facts.festival.active[0]) }),
    ...(facts.festival.next === undefined
      ? {}
      : { nextFestival: festivalView(facts.festival.next) }),
  };
}
