/**
 * passers-by-v1 (`gen2.passersBy`) and `market-calendar-v1` (`gen2.marketCalendar`) application
 * cadence: outside visits come from the one generic `outsiderFlowVisits` schedule (road meal
 * passers-by, seasonal visitors, market-day crowd and festival-window shoppers are its presets).
 * Each visit's buyers take a piece each of what is on sale where they come by, from a counter or a
 * stall alike, and pick the shop as everybody from outside does (`goShopping`). Outside money enters the seller's account and
 * the goods leave the shelf or the seller's stock; the world's time advance stops at every visit instant, so replay serves
 * the same buyers from the same counters.
 */
import { createEventEnvelope, createSeededRandom } from '@aivilization/sim-core';
import {
  goShopping,
  marketCalendarScheduleOf,
  outsiderFlowVisits,
  servingOf,
  soldToOutsiders,
  type OutsiderFlowVisit,
  type PassersByServedPayload,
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
  const worldEvents: WorldEvent[] = [];
  for (const visit of visits) {
    const dayIndex = visit.dayIndex;
    let { world } = input.state;
    for (const { payload } of worldEvents)
      world = soldToOutsiders(world, (payload as PassersByServedPayload).servings);
    const { bought, pulls } = goShopping({
      world,
      random: createSeededRandom(`${input.simulationId}:${visit.id}`),
      most: (commodity) =>
        Math.max(
          0,
          ...visit.demands.flatMap(({ wants }) =>
            wants.flatMap((want) => (want.commodity === commodity ? [want.maxUnitPriceCents] : [])),
          ),
        ),
      ...(visit.placeIds === undefined ? {} : { places: visit.placeIds }),
      errands: visit.demands.flatMap(({ buyers, wants }) => {
        const wanted = new Set(wants.map(({ commodity }) => commodity));
        return Array.from({ length: buyers }, () => ({
          cents: Infinity,
          units: 1,
          wants: (commodity: string) => wanted.has(commodity),
        }));
      }),
    });
    const id = `${input.requestId}:passers-by:${visit.id}`;
    const servings = [...bought].map(([offerId, quantity]) =>
      servingOf(commerce.offers[offerId]!, quantity, id),
    );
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
        id,
        simulationId: input.simulationId,
        type: 'PassersByServed',
        sequence: input.state.worldSequence + 1 + worldEvents.length,
        occurredAt: now,
        payload: {
          at: visit.at,
          servings,
          ...(pulls.length === 0 ? {} : { pulls }),
          ...fields,
        },
      }),
    );
  }
  return { worldEvents };
}
