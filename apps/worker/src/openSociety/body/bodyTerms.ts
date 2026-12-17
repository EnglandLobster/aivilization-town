import { effectiveController, personallyControls } from '@aivilization/authority';
import { materialProductionWorkWindow } from '@aivilization/materials';
import { quoteResidentStudy, serviceStationUse, townFacilitiesOn } from '@aivilization/world';
import type {
  BodyLeg,
  BodyStopReason,
  BoundLegTerms,
  TownTimeInput,
  TravelRule,
} from './bodyTypes';
import type { OpenSocietyState } from '../types';
import {
  chooseTransitPair,
  ebikeMsBetween,
  hasActiveEbike,
  travelModeAt,
  walkMsBetween,
} from './bodyRoute';
import { cityLineBetween, hasCityLines } from './cityLines';
import { parseTownClock } from '@aivilization/society';

/**
 * The terms guard (`resident-body-v1`). A committing leg fixes its material terms when the intent
 * is submitted: `exact` is the counterparty, good, quantity, unit price, place, order state or
 * stop pair as it stood; `bounds` are the resident's own approvals (a fare ceiling, a minimum
 * proceeds, a maximum spend). Immediately before every committing step the guard recomputes the
 * current terms and compares them field for field. A mechanical version number is produced here
 * and only here, and only when `exact` still matches and every bound still holds; the executor
 * passes it explicitly. Anything else stops the chain before the call with the facts on hand.
 */
export type BodyRefusal = {
  readonly ok: false;
  readonly reason: BodyStopReason;
  readonly facts: Readonly<Record<string, unknown>>;
};
type LegTerms = { readonly ok: true; readonly terms: BoundLegTerms | null } | BodyRefusal;
export type LegCheck =
  | { readonly ok: true; readonly fill: Readonly<Record<string, number | string>> }
  | BodyRefusal;

/** Canonical JSON with sorted keys, for exact term comparison and stable digests. */
function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort((a, b) => a.localeCompare(b, 'en'))
    .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
    .join(',')}}`;
}

/**
 * Simulated milliseconds from a resident-facing time: a number of milliseconds, `HH:MM` (the
 * nearest such time at or after `now`), or `Day N HH:MM` / `Day N · HH:MM` with Day 1 the first
 * day. The readable forms need the town calendar's day length; without one they are unreadable.
 * They are parsed by the same `parseTownClock` the readable-time context uses, so the two can
 * never disagree.
 */
export function resolveTownTime(
  input: TownTimeInput,
  now: number,
  dayLengthMs: number | undefined,
): number | undefined {
  if (typeof input === 'number')
    return Number.isSafeInteger(input) && input >= 0 ? input : undefined;
  if (typeof input !== 'string') return undefined;
  const text = input.trim();
  // The CLI passes flags as text: a plain integer string is milliseconds even without a calendar.
  if (/^\d+$/u.test(text)) {
    const ms = Number(text);
    return Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined;
  }
  if (dayLengthMs === undefined) return undefined;
  return parseTownClock(text, dayLengthMs, now)?.atMs;
}

const transitUsesFare = (travel: TravelRule) => travel.mode === 'transit' || travel.mode === 'auto';

const stockOf = (state: OpenSocietyState, id: string) => state.world.materials?.stocks[id];
const offerOf = (state: OpenSocietyState, id: string) => state.world.residentCommerce?.offers[id];
const orderOf = (state: OpenSocietyState, id: string) => state.world.residentCommerce?.orders[id];
/**
 * habit-v2: the counter a tolerant buy-counter leg buys from now: its own offer while active and
 * within the price, else (with `orSamePlace`) the first other counter at that place selling the same
 * good within the price and with enough on the shelf, newest first. Undefined when none qualifies.
 */
function toleratedCounter(
  state: OpenSocietyState,
  actorId: string,
  leg: Extract<BodyLeg, { kind: 'buy-counter' }>,
) {
  const own = offerOf(state, leg.offerId);
  const max = leg.maxUnitPrice!;
  const fits = (offer: NonNullable<typeof own>) =>
    offer.active &&
    offer.counter === true &&
    offer.unitPrice <= max &&
    offer.sellerId !== actorId &&
    (offer.shelf === undefined || offer.shelf >= leg.quantity);
  if (own !== undefined && fits(own)) return own;
  if (leg.orSamePlace !== true || own?.placeId === undefined) return undefined;
  return Object.values(state.world.residentCommerce?.offers ?? {})
    .filter(
      (offer) => offer.placeId === own.placeId && offer.commodity === own.commodity && fits(offer),
    )
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'))[0];
}

/**
 * habit-v3: the same counter choice, but every failed condition is named instead of collapsing
 * into "price out of bounds". A buy habit naming a supplier only ever looks at that supplier's
 * counters; it never switches to another seller. Exactly one counter must be chosen by the written
 * terms: the named one, or (with orSamePlace) another counter of the same good at that place.
 */
type TolerantChoice =
  | { readonly ok: true; readonly counter: NonNullable<ReturnType<typeof offerOf>> }
  | BodyRefusal;

function toleratedCounterV3(
  state: OpenSocietyState,
  actorId: string,
  leg: Extract<BodyLeg, { kind: 'buy-counter' }>,
): TolerantChoice {
  const own = offerOf(state, leg.offerId);
  const max = leg.maxUnitPrice!;
  const supplierId = leg.supplierId;
  const base = {
    offerId: leg.offerId,
    maxUnitPrice: max,
    orSamePlace: leg.orSamePlace === true,
    ...(supplierId === undefined ? {} : { supplierId }),
  };
  if (own === undefined)
    return { ok: false, reason: 'state-drifted', facts: { ...base, missing: true } };
  const offers = Object.values(state.world.residentCommerce?.offers ?? {});
  const inScope = (offer: NonNullable<typeof own>) =>
    offer.id === own.id ||
    (leg.orSamePlace === true &&
      own.placeId !== undefined &&
      offer.placeId === own.placeId &&
      offer.commodity === own.commodity);
  const sellerAllowed = (offer: NonNullable<typeof own>) =>
    offer.sellerId !== actorId && (supplierId === undefined || offer.sellerId === supplierId);
  const scoped = offers.filter((offer) => inScope(offer) && offer.sellerId !== actorId);
  if (supplierId !== undefined && !scoped.some((offer) => offer.sellerId === supplierId))
    return {
      ok: false,
      reason: 'state-drifted',
      facts: { ...base, sellerId: own.sellerId, why: 'supplier-counter-missing' },
    };
  const ordered = scoped
    .filter(sellerAllowed)
    .sort(
      (a, b) =>
        Number(b.id === own.id) - Number(a.id === own.id) ||
        b.at - a.at ||
        a.id.localeCompare(b.id, 'en'),
    );
  let priceFail: (typeof ordered)[number] | undefined;
  let shelfFail: (typeof ordered)[number] | undefined;
  for (const offer of ordered) {
    if (!offer.active || offer.counter !== true) continue;
    if (offer.unitPrice > max) {
      priceFail = offer;
      continue;
    }
    if (offer.shelf !== undefined && offer.shelf < leg.quantity) {
      shelfFail = offer;
      continue;
    }
    return { ok: true, counter: offer };
  }
  if (priceFail !== undefined)
    return {
      ok: false,
      reason: 'price-out-of-bounds',
      facts: {
        ...base,
        offerId: priceFail.id,
        good: priceFail.commodity,
        unitPrice: priceFail.unitPrice,
        supplierId: priceFail.sellerId,
      },
    };
  if (shelfFail !== undefined)
    return {
      ok: false,
      reason: 'out-of-stock',
      facts: {
        ...base,
        offerId: shelfFail.id,
        good: shelfFail.commodity,
        available: shelfFail.shelf ?? 0,
        requested: leg.quantity,
        supplierId: shelfFail.sellerId,
      },
    };
  return {
    ok: false,
    reason: 'out-of-stock',
    facts: { ...base, good: own.commodity, available: 0, requested: leg.quantity },
  };
}

/** Whether a buy-counter leg carries habit-v2 tolerance, and whether the town allows it. */
function tolerance(
  state: OpenSocietyState,
  leg: Extract<BodyLeg, { kind: 'buy-counter' }>,
): 'exact' | 'tolerant' | BodyRefusal {
  if (leg.supplierId !== undefined && state.habitTerms?.version !== 'habit-v3')
    return { ok: false, reason: 'terms-changed', facts: { supplierId: 'needs-habit-v3' } };
  if (
    leg.maxUnitPrice === undefined &&
    leg.orSamePlace === undefined &&
    leg.supplierId === undefined
  )
    return 'exact';
  if (state.habitTerms === undefined)
    return { ok: false, reason: 'terms-changed', facts: { tolerance: 'needs-habit-v2' } };
  if (!(typeof leg.maxUnitPrice === 'number' && leg.maxUnitPrice > 0))
    return { ok: false, reason: 'price-out-of-bounds', facts: { maxUnitPrice: 'required' } };
  return 'tolerant';
}
const productionOf = (state: OpenSocietyState, id: string) =>
  state.world.materials?.productions[id];
const sourceOf = (state: OpenSocietyState, id: string) =>
  state.world.materials?.extraction?.sources[id];

/** Quote study and its teaching station at a planned place (a shallow agent projection). */
function studyAt(
  state: OpenSocietyState,
  actorId: string,
  durationSeconds: number,
  locationId: string | null,
) {
  const world = state.world;
  const agent = world.agents[actorId];
  const projected =
    locationId === null || agent === undefined
      ? world
      : ({
          ...world,
          agents: { ...world.agents, [actorId]: { ...agent, locationId } },
        } as typeof world);
  const quote = quoteResidentStudy(projected, actorId, durationSeconds);
  const station = townFacilitiesOn(projected)
    ? serviceStationUse(projected, actorId, 'teachingStations', durationSeconds)
    : undefined;
  return { quote, station };
}

/**
 * Bind the terms of one leg as they stand now. `null` means the leg commits no external terms
 * (a walk, eating your own food, giving something away). A failure refuses the whole intent.
 */
export function bindLegTerms(
  state: OpenSocietyState,
  actorId: string,
  leg: BodyLeg,
  now: number,
  dayLengthMs: number | undefined,
  plannedLocationId?: string,
): LegTerms {
  const world = state.world;
  const actor = world.agents[actorId];
  switch (leg.kind) {
    case 'go': {
      const mode = travelModeAt(state, actorId, leg.to, leg.travel, plannedLocationId);
      if (typeof mode === 'object') return mode;
      const origin = plannedLocationId ?? world.agents[actorId]?.locationId ?? null;
      if (mode === 'walk')
        return { ok: true, terms: { exact: { mode: 'walk', origin }, bounds: {} } };
      if (mode === 'ebike')
        return { ok: true, terms: { exact: { mode: 'ebike', origin }, bounds: {} } };
      const pair = chooseTransitPair(state, actorId, leg.to, now, plannedLocationId);
      if ('ok' in pair) return pair;
      return {
        ok: true,
        terms: {
          exact: {
            mode: 'transit',
            origin,
            fromStopId: pair.fromStopId,
            toStopId: pair.toStopId,
          },
          bounds: transitUsesFare(leg.travel) ? { maxFare: leg.travel.maxFare } : {},
        },
      };
    }
    case 'fetch': {
      // body-input-v2 N3: the stock an earlier gather opens here is bound when the leg runs.
      if (leg.stockId === undefined)
        return {
          ok: true,
          terms: {
            exact: {
              stockId: null,
              stockFromLeg: leg.stockFromLeg ?? null,
              commodity: leg.commodity,
              quantity: leg.quantity,
            },
            bounds: {},
          },
        };
      const stock = stockOf(state, leg.stockId);
      if (!stock)
        return {
          ok: false,
          reason: 'out-of-stock',
          facts: { stockId: leg.stockId, missing: true },
        };
      if (!personallyControls(stock, actorId))
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { stockId: leg.stockId, controlledBy: effectiveController(stock) },
        };
      return {
        ok: true,
        terms: {
          exact: { stockId: leg.stockId, commodity: leg.commodity, quantity: leg.quantity },
          bounds: {},
        },
      };
    }
    case 'stash': {
      if (leg.stockId !== undefined) {
        const stock = stockOf(state, leg.stockId);
        if (!stock)
          return {
            ok: false,
            reason: 'state-drifted',
            facts: { stockId: leg.stockId, missing: true },
          };
        if (!personallyControls(stock, actorId))
          return {
            ok: false,
            reason: 'state-drifted',
            facts: { stockId: leg.stockId, controlledBy: effectiveController(stock) },
          };
      }
      return {
        ok: true,
        terms: {
          exact: { stockId: leg.stockId ?? null, commodity: leg.commodity, quantity: leg.quantity },
          bounds: {},
        },
      };
    }
    case 'sell-outside':
      return {
        ok: true,
        terms: {
          exact: { commodity: leg.commodity, quantity: leg.quantity },
          bounds: { minCurrencyOut: leg.minCurrencyOut },
        },
      };
    case 'buy-outside':
      return {
        ok: true,
        terms: {
          exact: { commodity: leg.commodity, quantity: leg.quantity },
          bounds: { maxCurrencyIn: leg.maxCurrencyIn },
        },
      };
    case 'buy-counter': {
      const mode = tolerance(state, leg);
      if (mode !== 'exact' && mode !== 'tolerant') return mode;
      if (mode === 'tolerant') {
        // habit-v3: resolve the counter by the written terms now and name every failed condition;
        // the bound place is the chosen counter's own place. Planning stops at bind too when the
        // counter is sold out, the price is above the written line, or the account is short.
        if (state.habitTerms?.version === 'habit-v3') {
          const choice = toleratedCounterV3(state, actorId, leg);
          if (!choice.ok) return choice;
          const counter = choice.counter;
          const total = counter.unitPrice * leg.quantity;
          if (total > leg.maxTotal)
            return fail('price-out-of-bounds', {
              total,
              maxTotal: leg.maxTotal,
              unitPrice: counter.unitPrice,
              offerId: counter.id,
              good: counter.commodity,
              ...(leg.supplierId === undefined ? {} : { supplierId: leg.supplierId }),
            });
          if (actor === undefined || actor.balance < total)
            return fail('insufficient-funds', {
              total,
              balance: actor?.balance ?? 0,
              offerId: counter.id,
              good: counter.commodity,
              ...(leg.supplierId === undefined ? {} : { supplierId: leg.supplierId }),
            });
          return {
            ok: true,
            terms: {
              exact: {
                commodity: counter.commodity,
                placeId: counter.placeId ?? null,
                status: 'active',
                ...(leg.supplierId === undefined ? {} : { supplierId: leg.supplierId }),
              },
              bounds: { maxTotal: leg.maxTotal, maxUnitPrice: leg.maxUnitPrice! },
            },
          };
        }
        // habit-v2: the bound terms are the good and the place; the price is the resident's own
        // highest unit price, and the counter is the first that fits when the step runs.
        const place = offerOf(state, leg.offerId)?.placeId;
        const counter = toleratedCounter(state, actorId, leg);
        if (counter === undefined)
          return {
            ok: false,
            reason: 'price-out-of-bounds',
            facts: {
              offerId: leg.offerId,
              maxUnitPrice: leg.maxUnitPrice,
              orSamePlace: leg.orSamePlace === true,
            },
          };
        return {
          ok: true,
          terms: {
            exact: { commodity: counter.commodity, placeId: place ?? null, status: 'active' },
            bounds: { maxTotal: leg.maxTotal, maxUnitPrice: leg.maxUnitPrice! },
          },
        };
      }
      const offer = offerOf(state, leg.offerId);
      if (!offer)
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { offerId: leg.offerId, missing: true },
        };
      if (leg.offerRevision !== offer.revision)
        return {
          ok: false,
          reason: 'terms-changed',
          facts: {
            offerId: leg.offerId,
            offerRevision: leg.offerRevision,
            revision: offer.revision,
          },
        };
      if (!offer.active || offer.counter !== true)
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { offerId: leg.offerId, active: offer.active, counter: offer.counter === true },
        };
      if (actor === undefined || actor.balance < offer.unitPrice * leg.quantity)
        return {
          ok: false,
          reason: 'insufficient-funds',
          facts: { needed: offer.unitPrice * leg.quantity, balance: actor?.balance ?? 0 },
        };
      return {
        ok: true,
        terms: {
          exact: {
            offerId: leg.offerId,
            sellerId: offer.sellerId,
            commodity: offer.commodity,
            unitPrice: offer.unitPrice,
            placeId: offer.placeId ?? null,
            status: 'active',
          },
          bounds: { maxTotal: leg.maxTotal },
        },
      };
    }
    case 'deliver': {
      const order = orderOf(state, leg.orderId);
      if (!order)
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { orderId: leg.orderId, missing: true },
        };
      if (leg.orderRevision !== order.revision)
        return {
          ok: false,
          reason: 'terms-changed',
          facts: {
            orderId: leg.orderId,
            orderRevision: leg.orderRevision,
            revision: order.revision,
          },
        };
      if (order.sellerId !== actorId)
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { orderId: leg.orderId, sellerId: order.sellerId },
        };
      return {
        ok: true,
        terms: {
          exact: {
            orderId: leg.orderId,
            sellerId: order.sellerId,
            buyerId: order.buyerId,
            commodity: order.commodity,
            quantity: order.quantity,
            total: order.total,
            status: order.status,
          },
          bounds: {},
        },
      };
    }
    case 'give':
      return {
        ok: true,
        terms: {
          exact: { to: leg.to, commodity: leg.commodity, quantity: leg.quantity },
          bounds: {},
        },
      };
    case 'eat':
      return {
        ok: true,
        terms: { exact: { commodity: leg.commodity, quantity: leg.quantity }, bounds: {} },
      };
    case 'sleep': {
      const until = resolveTownTime(leg.until, now, dayLengthMs);
      if (until === undefined)
        return {
          ok: false,
          reason: 'terms-changed',
          facts: { until: leg.until, unreadable: true },
        };
      return { ok: true, terms: { exact: { until }, bounds: {} } };
    }
    case 'study': {
      const study = state.world.residentStudy;
      const until = resolveTownTime(leg.until, now, dayLengthMs);
      const locationId = plannedLocationId ?? actor?.locationId ?? null;
      if (until === undefined || study === undefined || locationId === null)
        return {
          ok: false,
          reason: 'state-drifted',
          facts: {
            until: leg.until,
            study: study !== undefined,
            locationId,
          },
        };
      const durationSeconds = Math.max(1, Math.round((until - now) / 1000));
      const { quote, station } = studyAt(state, actorId, durationSeconds, locationId);
      if (!quote.accepted)
        return { ok: false, reason: `refused:${quote.reason}`, facts: { reason: quote.reason } };
      if (station !== undefined && !station.accepted)
        return {
          ok: false,
          reason: `refused:${station.reason}`,
          facts: { reason: station.reason, locationId },
        };
      const tuition = quote.terms.allocation.residentCents;
      const charge = station?.accepted && station.charge ? station.charge.amount : 0;
      return {
        ok: true,
        terms: {
          exact: {
            until,
            locationId,
            provider: study.configuration.source.sourceId,
            model: quote.terms.modelVersion,
          },
          bounds: { maxTuition: tuition + charge },
        },
      };
    }
    case 'work': {
      const until = resolveTownTime(leg.until, now, dayLengthMs);
      if (until === undefined)
        return {
          ok: false,
          reason: 'terms-changed',
          facts: { until: leg.until, unreadable: true },
        };
      return {
        ok: true,
        terms: {
          exact: {
            occupationName: leg.occupationName,
            enterpriseId: leg.enterpriseId ?? null,
            until,
          },
          bounds: {},
        },
      };
    }
    case 'gather': {
      const source = sourceOf(state, leg.sourceId);
      if (!source)
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { sourceId: leg.sourceId, missing: true },
        };
      if (leg.stockId !== undefined) {
        const stock = stockOf(state, leg.stockId);
        if (!stock || !personallyControls(stock, actorId))
          return {
            ok: false,
            reason: 'state-drifted',
            facts: { stockId: leg.stockId, missing: stock === undefined },
          };
      }
      return {
        ok: true,
        terms: {
          exact: {
            sourceId: leg.sourceId,
            stockId: leg.stockId ?? null,
            forSeconds: leg.forSeconds,
          },
          bounds: {},
        },
      };
    }
    case 'produce': {
      const production = productionOf(state, leg.productionId);
      if (!production || !production.workers.includes(actorId))
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { productionId: leg.productionId, missing: production === undefined },
        };
      return {
        ok: true,
        terms: {
          exact: {
            productionId: leg.productionId,
            recipe: stable(production.recipe),
            quantity: production.quantity,
            productName: production.productName,
          },
          bounds: {},
        },
      };
    }
  }
}

const fail = (reason: BodyStopReason, facts: Readonly<Record<string, unknown>>): BodyRefusal => ({
  ok: false,
  reason,
  facts,
});

/** Field-by-field difference between the bound exact terms and their current values. */
function changedFields(
  bound: Readonly<Record<string, string | number | boolean | null>>,
  current: Readonly<Record<string, string | number | boolean | null>>,
): { field: string; bound: unknown; now: unknown }[] {
  const keys = new Set([...Object.keys(bound), ...Object.keys(current)]);
  const changed: { field: string; bound: unknown; now: unknown }[] = [];
  for (const field of [...keys].sort((a, b) => a.localeCompare(b, 'en')))
    if (stable(bound[field] ?? null) !== stable(current[field] ?? null))
      changed.push({ field, bound: bound[field] ?? null, now: current[field] ?? null });
  return changed;
}
const termsChanged = (changed: ReturnType<typeof changedFields>): BodyRefusal =>
  fail('terms-changed', { changed });

function withinUntil(now: number, validUntil: number): BodyRefusal | undefined {
  return now >= validUntil ? fail('expired', { validUntil }) : undefined;
}

/**
 * Re-check one leg's terms now. Runs before every committing step, not only at submission.
 * `fill` holds the mechanical values the world command needs, and the executor passes them
 * explicitly (never through `withMechanicalArguments`).
 */
/**
 * `body-input-v2` N3: a fetch whose stock is the one an earlier gather of the intent opened here,
 * bound now by the `stocks.withdraw` rule: your own stock at this place, not closed, holding the
 * goods, the first by id. Nothing else is chosen: no stock, wrong place or too little stops.
 */
function deferredFetch(
  state: OpenSocietyState,
  actorId: string,
  leg: Extract<BodyLeg, { kind: 'fetch' }>,
  exact: Parameters<typeof changedFields>[0] | undefined,
): LegCheck {
  const changed = changedFields(exact ?? {}, {
    stockId: null,
    stockFromLeg: leg.stockFromLeg ?? null,
    commodity: leg.commodity,
    quantity: leg.quantity,
  });
  if (changed.length) return termsChanged(changed);
  const here = state.world.agents[actorId]?.locationId ?? undefined;
  const stock = Object.values(state.world.materials?.stocks ?? {})
    .filter(
      (candidate) =>
        candidate.locationId === here &&
        candidate.status !== 'closed' &&
        personallyControls(candidate, actorId) &&
        (candidate.inventory[leg.commodity] ?? 0) >= leg.quantity,
    )
    .sort((left, right) => left.id.localeCompare(right.id, 'en'))[0];
  if (stock === undefined)
    return fail('out-of-stock', {
      commodity: leg.commodity,
      requested: leg.quantity,
      here: here ?? null,
      stockFromLeg: leg.stockFromLeg ?? null,
    });
  return { ok: true, fill: { stockId: stock.id, expectedRevision: stock.revision } };
}

export function checkLegTerms(
  state: OpenSocietyState,
  actorId: string,
  leg: BodyLeg,
  bound: BoundLegTerms | null,
  now: number,
  validUntil: number,
  policy: { readonly maxWalkLegMs: number },
): LegCheck {
  const expired = withinUntil(now, validUntil);
  if (expired) return expired;
  const world = state.world;
  const actor = world.agents[actorId];
  const exact = bound?.exact;
  switch (leg.kind) {
    case 'go': {
      const mode = typeof exact?.mode === 'string' ? exact.mode : undefined;
      if (bound === null || mode === 'walk') {
        const to = leg.to;
        const ms = walkMsBetween(world, actor?.locationId ?? undefined, to);
        if (ms === undefined) return fail('route-unavailable', { to });
        if (ms > policy.maxWalkLegMs)
          return fail('route-unavailable', {
            walkLegMs: ms,
            maxWalkLegMs: policy.maxWalkLegMs,
            to,
          });
        return { ok: true, fill: {} };
      }
      if (mode === 'ebike' || (bound === null && leg.travel.mode === 'ebike')) {
        if (state.ebikes === undefined || !hasActiveEbike(state, actorId))
          return fail('ebike-unavailable', {
            ...(state.ebikes === undefined
              ? { ebikes: 'not-in-this-town' }
              : { owned: false, commodity: state.ebikes.commodity }),
          });
        const ms = ebikeMsBetween(
          world,
          actor?.locationId ?? undefined,
          leg.to,
          state.ebikes.speedMPerSecond,
        );
        if (ms === undefined) return fail('route-unavailable', { to: leg.to });
        if (ms > policy.maxWalkLegMs)
          return fail('route-unavailable', {
            ebikeLegMs: ms,
            maxWalkLegMs: policy.maxWalkLegMs,
            to: leg.to,
          });
        return { ok: true, fill: {} };
      }
      const transit = world.publicTransit;
      const fromStopId = typeof exact?.fromStopId === 'string' ? exact.fromStopId : undefined;
      const toStopId = typeof exact?.toStopId === 'string' ? exact.toStopId : undefined;
      if (!transit && hasCityLines(world)) {
        // The town's bus lines: the bound stops still joined by a line, its fare within bound.
        const line =
          fromStopId === undefined || toStopId === undefined
            ? undefined
            : cityLineBetween(world, fromStopId, toStopId);
        if (line === undefined) return fail('state-drifted', { fromStopId, toStopId });
        const maxFare =
          typeof bound?.bounds.maxFare === 'number'
            ? bound.bounds.maxFare
            : leg.travel.mode === 'transit' || leg.travel.mode === 'auto'
              ? leg.travel.maxFare
              : undefined;
        if (maxFare !== undefined && line.farePerSegment > maxFare)
          return fail('price-out-of-bounds', { fare: line.farePerSegment, maxFare });
        return { ok: true, fill: {} };
      }
      if (!transit) return fail('route-unavailable', { transit: 'not-in-this-town' });
      if (
        fromStopId === undefined ||
        toStopId === undefined ||
        !transit.stops.includes(fromStopId) ||
        !transit.stops.includes(toStopId) ||
        fromStopId === toStopId
      )
        return fail('state-drifted', { fromStopId, toStopId, stops: [...transit.stops] });
      const maxFare =
        typeof bound?.bounds.maxFare === 'number'
          ? bound.bounds.maxFare
          : leg.travel.mode === 'transit' || leg.travel.mode === 'auto'
            ? leg.travel.maxFare
            : undefined;
      if (maxFare !== undefined && transit.current.terms.fare > maxFare)
        return fail('price-out-of-bounds', {
          fare: transit.current.terms.fare,
          maxFare,
        });
      return { ok: true, fill: {} };
    }
    case 'fetch': {
      if (leg.stockId === undefined) return deferredFetch(state, actorId, leg, exact);
      const stock = stockOf(state, leg.stockId);
      if (!stock) return fail('out-of-stock', { stockId: leg.stockId, missing: true });
      if (!personallyControls(stock, actorId))
        return fail('state-drifted', {
          stockId: leg.stockId,
          controller: effectiveController(stock),
        });
      const current = { stockId: leg.stockId, commodity: leg.commodity, quantity: leg.quantity };
      const changed = changedFields(exact ?? {}, current);
      if (changed.length) return termsChanged(changed);
      const available = stock.inventory[leg.commodity] ?? 0;
      if (available < leg.quantity)
        return fail('out-of-stock', {
          commodity: leg.commodity,
          requested: leg.quantity,
          available,
          stockId: leg.stockId,
        });
      if (actor === undefined || actor.locationId !== stock.locationId)
        return fail('state-drifted', {
          here: actor?.locationId ?? null,
          stockLocationId: stock.locationId,
        });
      return { ok: true, fill: { expectedRevision: stock.revision } };
    }
    case 'stash': {
      const current = {
        stockId: leg.stockId ?? null,
        commodity: leg.commodity,
        quantity: leg.quantity,
      };
      const changed = changedFields(exact ?? {}, current);
      if (changed.length) return termsChanged(changed);
      if (leg.stockId === undefined) return { ok: true, fill: {} };
      const stock = stockOf(state, leg.stockId);
      if (!stock || !personallyControls(stock, actorId))
        return fail('state-drifted', { stockId: leg.stockId, missing: stock === undefined });
      if (actor === undefined || actor.locationId !== stock.locationId)
        return fail('state-drifted', {
          here: actor?.locationId ?? null,
          stockLocationId: stock.locationId,
        });
      const held = actor.inventory[leg.commodity] ?? 0;
      if (held < leg.quantity)
        return fail('out-of-stock', {
          commodity: leg.commodity,
          requested: leg.quantity,
          available: held,
        });
      return { ok: true, fill: { expectedRevision: stock.revision } };
    }
    case 'sell-outside':
    case 'buy-outside': {
      const current = { commodity: leg.commodity, quantity: leg.quantity };
      const changed = changedFields(exact ?? {}, current);
      if (changed.length) return termsChanged(changed);
      return { ok: true, fill: {} };
    }
    case 'buy-counter': {
      const mode = tolerance(state, leg);
      if (mode !== 'exact' && mode !== 'tolerant') return mode;
      if (mode === 'tolerant') {
        if (state.habitTerms?.version === 'habit-v3') {
          const choice = toleratedCounterV3(state, actorId, leg);
          if (!choice.ok) return choice;
          const counter = choice.counter;
          const total = counter.unitPrice * leg.quantity;
          if (total > leg.maxTotal)
            return fail('price-out-of-bounds', {
              total,
              maxTotal: leg.maxTotal,
              unitPrice: counter.unitPrice,
              offerId: counter.id,
              good: counter.commodity,
              ...(leg.supplierId === undefined ? {} : { supplierId: leg.supplierId }),
            });
          if (actor === undefined || actor.balance < total)
            return fail('insufficient-funds', {
              total,
              balance: actor?.balance ?? 0,
              offerId: counter.id,
              good: counter.commodity,
              ...(leg.supplierId === undefined ? {} : { supplierId: leg.supplierId }),
            });
          if (counter.placeId !== undefined && actor.locationId !== counter.placeId)
            return fail('state-drifted', {
              here: actor.locationId,
              placeId: counter.placeId,
              offerId: counter.id,
            });
          return { ok: true, fill: { offerId: counter.id, offerRevision: counter.revision } };
        }
        const counter = toleratedCounter(state, actorId, leg);
        if (counter === undefined)
          return fail('price-out-of-bounds', {
            offerId: leg.offerId,
            maxUnitPrice: leg.maxUnitPrice,
            orSamePlace: leg.orSamePlace === true,
          });
        const total = counter.unitPrice * leg.quantity;
        if (total > leg.maxTotal)
          return fail('price-out-of-bounds', { total, maxTotal: leg.maxTotal });
        if (actor === undefined || actor.balance < total)
          return fail('insufficient-funds', { total, balance: actor?.balance ?? 0 });
        if (counter.placeId !== undefined && actor.locationId !== counter.placeId)
          return fail('state-drifted', { here: actor.locationId, placeId: counter.placeId });
        return { ok: true, fill: { offerId: counter.id, offerRevision: counter.revision } };
      }
      const offer = offerOf(state, leg.offerId);
      if (!offer || !offer.active || offer.counter !== true)
        return fail('state-drifted', {
          offerId: leg.offerId,
          missing: offer === undefined,
          active: offer?.active,
        });
      const current = {
        offerId: leg.offerId,
        sellerId: offer.sellerId,
        commodity: offer.commodity,
        unitPrice: offer.unitPrice,
        placeId: offer.placeId ?? null,
        status: 'active',
      };
      const changed = changedFields(exact ?? {}, current);
      if (changed.length) return termsChanged(changed);
      const total = offer.unitPrice * leg.quantity;
      const maxTotal = bound?.bounds.maxTotal;
      if (maxTotal !== undefined && total > maxTotal)
        return fail('price-out-of-bounds', { total, maxTotal, unitPrice: offer.unitPrice });
      if (actor === undefined || actor.balance < total)
        return fail('insufficient-funds', { total, balance: actor?.balance ?? 0 });
      if (offer.placeId !== undefined && actor.locationId !== offer.placeId)
        return fail('state-drifted', {
          here: actor.locationId,
          placeId: offer.placeId,
        });
      return { ok: true, fill: { offerRevision: offer.revision } };
    }
    case 'deliver': {
      const order = orderOf(state, leg.orderId);
      if (!order) return fail('state-drifted', { orderId: leg.orderId, missing: true });
      const current = {
        orderId: leg.orderId,
        sellerId: order.sellerId,
        buyerId: order.buyerId,
        commodity: order.commodity,
        quantity: order.quantity,
        total: order.total,
        status: order.status,
      };
      const changed = changedFields(exact ?? {}, current);
      if (changed.length) return termsChanged(changed);
      return { ok: true, fill: { expectedRevision: order.revision } };
    }
    case 'give': {
      const recipient = world.agents[leg.to];
      if (!recipient) return fail('state-drifted', { to: leg.to, missing: true });
      const changed = changedFields(exact ?? {}, {
        to: leg.to,
        commodity: leg.commodity,
        quantity: leg.quantity,
      });
      if (changed.length) return termsChanged(changed);
      return { ok: true, fill: {} };
    }
    case 'eat': {
      const changed = changedFields(exact ?? {}, {
        commodity: leg.commodity,
        quantity: leg.quantity,
      });
      if (changed.length) return termsChanged(changed);
      const held = actor?.inventory[leg.commodity] ?? 0;
      if (held < leg.quantity)
        return fail('out-of-stock', {
          commodity: leg.commodity,
          requested: leg.quantity,
          available: held,
        });
      return { ok: true, fill: {} };
    }
    case 'sleep': {
      const until = typeof exact?.until === 'number' ? exact.until : undefined;
      if (until === undefined) return fail('terms-changed', { until: null });
      if (now >= until) return fail('expired', { until, validUntil });
      return { ok: true, fill: {} };
    }
    case 'study': {
      const until = typeof exact?.until === 'number' ? exact.until : undefined;
      if (until === undefined) return fail('terms-changed', { until: null });
      if (now >= until) return fail('expired', { until, validUntil });
      const study = world.residentStudy;
      const locationId = actor?.locationId ?? null;
      if (study === undefined || locationId === null)
        return fail('state-drifted', { study: study !== undefined, locationId });
      const durationSeconds = Math.max(1, Math.round((until - now) / 1000));
      const { quote, station } = studyAt(state, actorId, durationSeconds, locationId);
      if (!quote.accepted) return fail(`refused:${quote.reason}`, { reason: quote.reason });
      if (station !== undefined && !station.accepted)
        return fail(`refused:${station.reason}`, { reason: station.reason, locationId });
      const current = {
        until,
        locationId,
        provider: study.configuration.source.sourceId,
        model: quote.terms.modelVersion,
      };
      const changed = changedFields(exact ?? {}, current);
      if (changed.length) return termsChanged(changed);
      const tuition = quote.terms.allocation.residentCents;
      const charge = station?.accepted && station.charge ? station.charge.amount : 0;
      const maxTuition = bound?.bounds.maxTuition;
      if (maxTuition !== undefined && tuition + charge > maxTuition)
        return fail('price-out-of-bounds', {
          tuition: tuition + charge,
          maxTuition,
          locationId,
        });
      return { ok: true, fill: {} };
    }
    case 'work': {
      const until = typeof exact?.until === 'number' ? exact.until : undefined;
      if (until === undefined) return fail('terms-changed', { until: null });
      if (now >= until) return fail('expired', { until, validUntil });
      return { ok: true, fill: {} };
    }
    case 'gather': {
      const source = sourceOf(state, leg.sourceId);
      if (!source) return fail('state-drifted', { sourceId: leg.sourceId, missing: true });
      const changed = changedFields(exact ?? {}, {
        sourceId: leg.sourceId,
        stockId: leg.stockId ?? null,
        forSeconds: leg.forSeconds,
      });
      if (changed.length) return termsChanged(changed);
      const fill: Record<string, number> = { sourceRevision: source.revision };
      if (leg.stockId !== undefined) {
        const stock = stockOf(state, leg.stockId);
        if (!stock || !personallyControls(stock, actorId))
          return fail('state-drifted', { stockId: leg.stockId, missing: stock === undefined });
        fill.expectedRevision = stock.revision;
      }
      return { ok: true, fill };
    }
    case 'produce': {
      const production = productionOf(state, leg.productionId);
      if (!production || !production.workers.includes(actorId))
        return fail('state-drifted', {
          productionId: leg.productionId,
          missing: production === undefined,
        });
      const changed = changedFields(exact ?? {}, {
        productionId: leg.productionId,
        recipe: stable(production.recipe),
        quantity: production.quantity,
        productName: production.productName,
      });
      if (changed.length) return termsChanged(changed);
      const window = materialProductionWorkWindow(state.world.materials!, production);
      if (!window)
        return fail('refused:production-not-startable', { productionId: leg.productionId });
      return {
        ok: true,
        fill: { expectedRevision: production.revision, until: now + window.maximumDurationMs },
      };
    }
  }
}
