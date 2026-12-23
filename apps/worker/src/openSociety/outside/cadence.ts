/**
 * What the outside does for a town on its own: at midnight it looks at the day that closed and
 * settles how much of its extra buying each good still has and whether the town needs rescuing; in
 * the afternoon of a day of rescue its visitors buy at the town's counters.
 */
import {
  PORT_DAY_MS,
  portDayOf,
  portGoodOf,
  portReferencePriceAt,
  roundCents,
  supportOf,
  type OutsidePort,
} from '@aivilization/economy';
import { createEventEnvelope, createSeededRandom } from '@aivilization/sim-core';
import { goodsLeftOnSale, supportAfterDay, type WorldEvent } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { tradeDrainOn } from './balance';
import { outsidePortOf } from './port';

type Due = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
};

const afternoonOf = (port: OutsidePort, now: number): number =>
  portDayOf(now) * PORT_DAY_MS + port.terms.rescue.atMinute * 60_000;

/** The next instant the outside does something: a midnight, or the afternoon of a day of rescue. */
export function nextOutsideBoundary(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): number | undefined {
  const port = outsidePortOf(state, manifest);
  if (port === undefined) return undefined;
  const { now } = state.world.clock;
  const afternoon = afternoonOf(port, now);
  return port.book.rescue && afternoon > now ? afternoon : (portDayOf(now) + 1) * PORT_DAY_MS;
}

/** What is due from the outside now. The day's spoilage is taken before, so the books are closed. */
export function outsideEffects(input: Due): OpenSocietyEffects | undefined {
  const { state, manifest } = input;
  const port = outsidePortOf(state, manifest);
  if (port === undefined) return undefined;
  const { now } = state.world.clock;
  const midnight = portDayOf(now) * PORT_DAY_MS;
  const event =
    now === midnight && midnight > (port.book.reviewedAt ?? 0)
      ? reviewEvent(input, port, midnight)
      : now === afternoonOf(port, now) && port.book.rescue
        ? rescueEvent(input, port, now)
        : undefined;
  return event === undefined ? undefined : { worldEvents: [event] };
}

function reviewEvent(input: Due, port: OutsidePort, at: number): WorldEvent {
  const { world } = input.state;
  const day = portDayOf(at) - 1;
  const support = supportAfterDay(world, port, day);
  const rescue =
    tradeDrainOn(input.state.outsideBop, day) > port.terms.rescue.drainShare * world.moneySupply;
  return createEventEnvelope({
    id: `${input.requestId}:outside-review:${at}`,
    simulationId: input.manifest.simulationId,
    type: 'OutsideSupportReviewed',
    sequence: input.state.worldSequence + 1,
    occurredAt: at,
    payload: { at, support, rescue },
  });
}

/**
 * Visitors buy one thing each: every other one the best bargain, the rest whatever they come by.
 * They leave the town at least half of what each counter has, and take the less of a good the more
 * the town has been weaned off help with it.
 */
function rescueEvent(input: Due, port: OutsidePort, at: number): WorldEvent | undefined {
  const { world } = input.state;
  const commerce = world.residentCommerce;
  if (commerce === undefined || at <= (commerce.passersByServedAt ?? -1)) return undefined;
  const { terms, seed, book } = port;
  const most = (commodity: string): number => {
    const good = portGoodOf(terms, commodity);
    return good === undefined
      ? terms.rescue.maxUnitPrice
      : portReferencePriceAt(good, seed, portDayOf(at)) * (1 + terms.rescue.mostOverReference);
  };
  const { left, takeOne } = goodsLeftOnSale(world);
  const counters = Object.values(commerce.offers)
    .filter(
      (offer) =>
        !terms.rescue.notBought.includes(offer.commodity) &&
        offer.unitPrice <= most(offer.commodity),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((offer) => {
      const onSale = left(offer);
      const share = supportOf(book, offer.commodity) * (onSale >= 2 ? 0.5 : 1);
      return { offer, bargain: offer.unitPrice / most(offer.commodity), quota: onSale * share };
    });
  const bought = new Map<string, number>();
  const random = createSeededRandom(`${seed}:outside-rescue:${at}`);
  for (let buyer = 0; buyer < terms.rescue.buyers; buyer += 1) {
    const open = counters.filter(
      ({ offer, quota }) => left(offer) >= 1 && (bought.get(offer.id) ?? 0) + 1 <= quota,
    );
    if (open.length === 0) break;
    const { offer } =
      buyer % 2 === 0
        ? open.reduce((best, one) => (one.bargain < best.bargain ? one : best))
        : open[Math.floor(random.nextFloat() * open.length)]!;
    takeOne(offer);
    bought.set(offer.id, (bought.get(offer.id) ?? 0) + 1);
  }
  if (bought.size === 0) return undefined;
  return createEventEnvelope({
    id: `${input.requestId}:outside-rescue:${at}`,
    simulationId: input.manifest.simulationId,
    type: 'PassersByServed',
    sequence: input.state.worldSequence + 1,
    occurredAt: at,
    payload: {
      at,
      rescue: true as const,
      servings: [...bought].map(([offerId, quantity]) => {
        const { revision, commodity, unitPrice } = commerce.offers[offerId]!;
        const amount = roundCents(unitPrice * quantity);
        return { offerId, offerRevision: revision, commodity, quantity, unitPrice, amount };
      }),
    },
  });
}
