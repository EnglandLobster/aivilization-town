/**
 * passers-by-v1 (`gen2.passersBy`) and `market-calendar-v1` (`gen2.marketCalendar`) application
 * cadence: outside visits come from the one generic `outsiderFlowVisits` schedule (road meal
 * passers-by, seasonal visitors, market-day crowd and festival-window shoppers are its presets).
 * Each visit's buyers shop at the town's open counters under the same rule: half pick the cheapest
 * qualifying counter, half take the first counter their road passes; a counter that is empty,
 * overpriced or not open gets none of them. Outside money enters the seller's account and the
 * goods leave the shelf; the world's time advance stops at every visit instant, so replay serves
 * the same buyers from the same counters.
 */
import type { Offer } from '@aivilization/commerce';
import { roundCents } from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  marketCalendarScheduleOf,
  outsiderFlowVisits,
  type MarketCalendarGood,
  type OutsiderFlowVisit,
  type TownDefinition,
  type WorldEvent,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

const DAY_MS = 86_400_000;

const outsideEnabled = (definition: TownDefinition | undefined): boolean =>
  definition?.gen2?.passersBy !== undefined || definition?.gen2?.marketCalendar !== undefined;

function visitsIn(
  definition: TownDefinition | undefined,
  state: OpenSocietyState,
  from: number,
  to: number,
  dayMs: number,
): readonly OutsiderFlowVisit[] {
  return outsiderFlowVisits({
    definition,
    ...(marketCalendarScheduleOf(definition, state.world) === undefined
      ? {}
      : { schedule: marketCalendarScheduleOf(definition, state.world)! }),
    from,
    to,
    dayMs,
  });
}

/** The next outside-buyer visit after now; undefined when no clause schedules any. */
export function nextPassersByBoundary(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
  dayMs: number = DAY_MS,
): number | undefined {
  if (!outsideEnabled(definition) || state.world.residentCommerce === undefined) return undefined;
  const now = state.world.clock.now;
  return visitsIn(definition, state, now, now + 40 * dayMs, dayMs)[0]?.at;
}

type CounterCandidate = {
  readonly offer: Offer & { readonly shelf: number };
  readonly cap: number;
};

function offerCounters(
  commerce: NonNullable<OpenSocietyState['world']['residentCommerce']>,
  goods: readonly MarketCalendarGood[],
  places?: readonly string[],
): CounterCandidate[] {
  const caps = new Map(goods.map((good) => [good.commodity, good.maxUnitPriceCents]));
  return Object.values(commerce.offers)
    .filter(
      (offer): offer is Offer & { readonly shelf: number } =>
        offer.active &&
        offer.counter === true &&
        caps.has(offer.commodity) &&
        offer.unitPrice <= caps.get(offer.commodity)! &&
        (offer.shelf ?? 0) >= 1 &&
        (places === undefined || (offer.placeId !== undefined && places.includes(offer.placeId))),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((offer) => ({ offer, cap: caps.get(offer.commodity)! }));
}

/**
 * The servings of every outside visit since the last one served, up to now: one `PassersByServed`
 * world fact per visit (empty servings when nobody found a counter, the visit time still recorded
 * so the clock and the crowd record advance).
 */
export function passersByEffects(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition | undefined;
  readonly simulationId: string;
  readonly requestId: string;
  readonly dayMs?: number;
}): OpenSocietyEffects {
  const commerce = input.state.world.residentCommerce;
  if (commerce === undefined || !outsideEnabled(input.definition)) return {};
  const now = input.state.world.clock.now;
  const dayMs = input.dayMs ?? DAY_MS;
  const from = commerce.passersByServedAt ?? -1;
  const visits = visitsIn(input.definition, input.state, Math.max(from, now - dayMs), now, dayMs);
  if (visits.length === 0) return {};
  const shelf = new Map<string, number>();
  const worldEvents: WorldEvent[] = [];
  for (const visit of visits) {
    const dayIndex = visit.dayIndex;
    const sell = (
      candidates: readonly CounterCandidate[],
      buyers: number,
      buyerOffset: number,
    ): Map<string, number> => {
      const bought = new Map<string, number>();
      const left = (candidate: CounterCandidate) =>
        shelf.get(candidate.offer.id) ?? candidate.offer.shelf;
      for (let buyer = 0; buyer < buyers; buyer += 1) {
        const open = candidates.filter((candidate) => left(candidate) >= 1);
        if (open.length === 0) break;
        const chosen =
          buyer % 2 === 0
            ? open.reduce((best, candidate) =>
                candidate.offer.unitPrice / candidate.cap < best.offer.unitPrice / best.cap
                  ? candidate
                  : best,
              )
            : open[(buyerOffset + buyer) % open.length]!;
        shelf.set(chosen.offer.id, left(chosen) - 1);
        bought.set(chosen.offer.id, (bought.get(chosen.offer.id) ?? 0) + 1);
      }
      return bought;
    };
    const bought = new Map<string, number>();
    for (const [demandIndex, demand] of visit.demands.entries()) {
      const candidates = offerCounters(commerce, demand.wants, visit.placeIds);
      const demandBought = sell(candidates, demand.buyers, dayIndex * 7 + demandIndex * 13);
      for (const [offerId, quantity] of demandBought)
        bought.set(offerId, (bought.get(offerId) ?? 0) + quantity);
    }
    const servings = [...bought].map(([offerId, quantity]) => {
      const offer = commerce.offers[offerId]!;
      return {
        offerId,
        offerRevision: offer.revision,
        commodity: offer.commodity,
        quantity,
        unitPrice: offer.unitPrice,
        amount: roundCents(offer.unitPrice * quantity),
      };
    });
    const expectedBuyers = visit.demands.reduce((sum, demand) => sum + demand.buyers, 0);
    const fields = visit.marketDay
      ? {
          channel: 'market-day' as const,
          dayIndex,
          expectedBuyers,
        }
      : visit.festivalId !== undefined
        ? {
            channel: 'festival' as const,
            dayIndex,
            expectedBuyers,
            festivalId: visit.festivalId,
            ...(visit.demandMultiplierBps === undefined
              ? {}
              : { demandMultiplierBps: visit.demandMultiplierBps }),
          }
        : {};
    worldEvents.push(
      createEventEnvelope({
        id: `${input.requestId}:passers-by:${visit.id}`,
        simulationId: input.simulationId,
        type: 'PassersByServed',
        sequence: input.state.worldSequence + 1 + worldEvents.length,
        occurredAt: now,
        payload: { at: visit.at, servings, ...fields },
      }),
    );
  }
  return { worldEvents };
}
