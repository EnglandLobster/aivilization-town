/**
 * passers-by-v1 (`gen2.passersBy`): people on the road stop at meal times and buy a portion from a
 * town counter. The definition says how many pass and what they would pay at most; the town's
 * counters (what is on the shelf, at what price) decide who serves them. The world's time advance
 * stops at every meal time, so a replay serves the same diners from the same counters.
 */
import type { Offer } from '@aivilization/commerce';
import { roundCents } from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { PassersByTerms, TownDefinition, WorldEvent } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

const DAY_MS = 86_400_000;

const termsOf = (definition: TownDefinition | undefined): PassersByTerms | undefined =>
  definition?.gen2?.passersBy;

const minuteOf = (at: string) => Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));

/** Every meal instant in `(from, to]`, in order, with its meal. */
function mealsBetween(
  terms: PassersByTerms,
  from: number,
  to: number,
  dayMs: number,
): { readonly at: number; readonly meal: PassersByTerms['meals'][number] }[] {
  const out: { at: number; meal: PassersByTerms['meals'][number] }[] = [];
  const firstDay = Math.floor(Math.max(0, from) / dayMs);
  for (let day = firstDay; day * dayMs <= to; day += 1)
    for (const meal of terms.meals) {
      const at = day * dayMs + Math.round((minuteOf(meal.at) / 1440) * dayMs);
      if (at > from && at <= to) out.push({ at, meal });
    }
  return out.sort((a, b) => a.at - b.at);
}

/** The next meal time after now; undefined when the town has no passers-by. */
export function nextPassersByBoundary(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
  dayMs: number = DAY_MS,
): number | undefined {
  const terms = termsOf(definition);
  if (terms === undefined || state.world.residentCommerce === undefined) return undefined;
  const now = state.world.clock.now;
  return mealsBetween(terms, now, now + 2 * dayMs, dayMs)[0]?.at;
}

/**
 * The servings of every meal time since the last one served, up to now: one `PassersByServed`
 * world fact per meal time (none when nobody found a counter, the meal time still recorded).
 */
export function passersByEffects(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition | undefined;
  readonly simulationId: string;
  readonly requestId: string;
  readonly dayMs?: number;
}): OpenSocietyEffects {
  const terms = termsOf(input.definition);
  const commerce = input.state.world.residentCommerce;
  if (terms === undefined || commerce === undefined) return {};
  const now = input.state.world.clock.now;
  const dayMs = input.dayMs ?? DAY_MS;
  const from = commerce.passersByServedAt ?? -1;
  const meals = mealsBetween(terms, Math.max(from, now - dayMs), now, dayMs);
  if (meals.length === 0) return {};
  const shelf = new Map<string, number>();
  const worldEvents: WorldEvent[] = [];
  for (const { at, meal } of meals) {
    const cap = new Map(meal.menu.map((dish) => [dish.commodity, dish.maxUnitPrice]));
    const counters = Object.values(commerce.offers)
      .filter(
        (offer): offer is Offer & { readonly shelf: number } =>
          offer.active &&
          offer.counter === true &&
          cap.has(offer.commodity) &&
          offer.unitPrice <= cap.get(offer.commodity)! &&
          (offer.shelf ?? 0) >= 1,
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const left = (offer: Offer) => shelf.get(offer.id) ?? offer.shelf ?? 0;
    // The season's visitors staying in town now come as well (visitors-v1's schedule).
    const staying =
      meal.visitors === true
        ? (input.definition?.w2?.visitors ?? []).filter(
            (visitor) => visitor.arrivesAt <= at && at < visitor.leavesAt,
          ).length
        : 0;
    const diners = meal.diners + staying;
    if (diners === 0) continue;
    const bought = new Map<string, number>();
    const day = Math.floor(at / dayMs);
    for (let diner = 0; diner < diners; diner += 1) {
      const open = counters.filter((offer) => left(offer) >= 1);
      if (open.length === 0) break;
      // Half look for the best price; half stop at the first counter their road passes.
      const chosen =
        diner % 2 === 0
          ? open.reduce((best, offer) =>
              offer.unitPrice / cap.get(offer.commodity)! <
              best.unitPrice / cap.get(best.commodity)!
                ? offer
                : best,
            )
          : open[(day * 7 + diner) % open.length]!;
      shelf.set(chosen.id, left(chosen) - 1);
      bought.set(chosen.id, (bought.get(chosen.id) ?? 0) + 1);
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
    worldEvents.push(
      createEventEnvelope({
        id: `${input.requestId}:passers-by:${at}`,
        simulationId: input.simulationId,
        type: 'PassersByServed',
        sequence: input.state.worldSequence + 1 + worldEvents.length,
        occurredAt: now,
        payload: { at, servings },
      }),
    );
  }
  return { worldEvents };
}
