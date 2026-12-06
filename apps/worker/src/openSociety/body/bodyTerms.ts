import { effectiveController, personallyControls } from '@aivilization/authority';
import { materialProductionWorkWindow } from '@aivilization/materials';
import type {
  BodyLeg,
  BodyStopReason,
  BoundLegTerms,
  TownTimeInput,
  TravelRule,
} from './bodyTypes';
import type { OpenSocietyState, ResidentActionPlanStep } from '../types';
import { chooseTransitPair, walkMsBetween } from './bodyRoute';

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
export type LegTerms = { readonly ok: true; readonly terms: BoundLegTerms | null } | BodyRefusal;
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
const minute = (h: number, m: number) => h * 60 + m;

/**
 * Simulated milliseconds from a resident-facing time: a number of milliseconds, `HH:MM` (the
 * nearest such time at or after `now`), or `Day N HH:MM` / `Day N · HH:MM` with Day 1 the first
 * day. The readable forms need the town calendar's day length; without one they are unreadable.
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
  const day = /^Day\s+(\d+)(?:\s+|\s*·\s*)(\d{1,2}):(\d{2})$/.exec(text);
  const clock = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (
    (!day && !clock) ||
    dayLengthMs === undefined ||
    !Number.isSafeInteger(dayLengthMs) ||
    dayLengthMs < 1440
  )
    return undefined;
  const h = Number(day ? day[2] : clock![1]);
  const m = Number(day ? day[3] : clock![2]);
  if (h > 23 || m > 59) return undefined;
  const minutes = minute(h, m);
  const atMinute = (dayIndex: number) =>
    dayIndex * dayLengthMs + Math.ceil((minutes * dayLengthMs) / 1440);
  if (day) {
    const dayIndex = Number(day[1]) - 1;
    return dayIndex < 0 ? undefined : atMinute(dayIndex);
  }
  let at = atMinute(Math.floor(now / dayLengthMs));
  while (at < now) at += dayLengthMs;
  return at;
}

const transitUsesFare = (travel: TravelRule) => travel.mode !== 'walk';

const stockOf = (state: OpenSocietyState, id: string) => state.world.materials?.stocks[id];
const offerOf = (state: OpenSocietyState, id: string) => state.world.residentCommerce?.offers[id];
const orderOf = (state: OpenSocietyState, id: string) => state.world.residentCommerce?.orders[id];
const productionOf = (state: OpenSocietyState, id: string) =>
  state.world.materials?.productions[id];
const sourceOf = (state: OpenSocietyState, id: string) =>
  state.world.materials?.extraction?.sources[id];

/** The mechanical placeholder tokens an action-plan step may carry. */
const placeholder = (key: string, value: unknown) => {
  if ((key === 'expectedRevision' || key === 'sourceRevision') && value === 'current') return true;
  return key === 'until' && value === 'complete';
};
const staticArguments = (step: ResidentActionPlanStep) =>
  Object.fromEntries(
    Object.entries(step.arguments).filter(([key, value]) => !placeholder(key, value)),
  );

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
): LegTerms {
  const world = state.world;
  const actor = world.agents[actorId];
  switch (leg.kind) {
    case 'go': {
      if (leg.travel.mode === 'walk') return { ok: true, terms: null };
      const pair = chooseTransitPair(state, actorId, leg.to, now);
      if ('ok' in pair) return pair;
      return {
        ok: true,
        terms: {
          exact: { fromStopId: pair.fromStopId, toStopId: pair.toStopId },
          bounds: transitUsesFare(leg.travel) ? { maxFare: leg.travel.maxFare } : {},
        },
      };
    }
    case 'fetch': {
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
      const offer = offerOf(state, leg.offerId);
      if (!offer)
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { offerId: leg.offerId, missing: true },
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
    case 'sleep':
    case 'study': {
      const until = resolveTownTime(leg.until, now, dayLengthMs);
      if (until === undefined)
        return {
          ok: false,
          reason: 'terms-changed',
          facts: { until: leg.until, unreadable: true },
        };
      return { ok: true, terms: { exact: { until }, bounds: {} } };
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
    case 'raw':
      return {
        ok: true,
        terms: {
          exact: {
            capability: leg.step.capability,
            arguments: stable(staticArguments(leg.step)),
          },
          bounds: {},
        },
      };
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
      if (bound === null) {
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
      const transit = world.publicTransit;
      if (!transit) return fail('route-unavailable', { transit: 'not-in-this-town' });
      const fromStopId = typeof exact?.fromStopId === 'string' ? exact.fromStopId : undefined;
      const toStopId = typeof exact?.toStopId === 'string' ? exact.toStopId : undefined;
      if (
        fromStopId === undefined ||
        toStopId === undefined ||
        !transit.stops.includes(fromStopId) ||
        !transit.stops.includes(toStopId) ||
        fromStopId === toStopId
      )
        return fail('state-drifted', { fromStopId, toStopId, stops: [...transit.stops] });
      if (leg.travel.mode !== 'walk' && transit.current.terms.fare > leg.travel.maxFare)
        return fail('price-out-of-bounds', {
          fare: transit.current.terms.fare,
          maxFare: leg.travel.maxFare,
        });
      return { ok: true, fill: {} };
    }
    case 'fetch': {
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
    case 'sleep':
    case 'study': {
      const until = typeof exact?.until === 'number' ? exact.until : undefined;
      if (until === undefined) return fail('terms-changed', { until: null });
      if (now >= until) return fail('expired', { until, validUntil });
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
    case 'raw':
      return checkRaw(state, actorId, leg.step, bound, now);
  }
}

function checkRaw(
  state: OpenSocietyState,
  actorId: string,
  step: ResidentActionPlanStep,
  bound: BoundLegTerms | null,
  now: number,
): LegCheck {
  const changed = changedFields(bound?.exact ?? {}, {
    capability: step.capability,
    arguments: stable(staticArguments(step)),
  });
  if (changed.length) return termsChanged(changed);
  const args = step.arguments;
  const fill: Record<string, number | string> = {};
  const id =
    typeof args.id === 'string'
      ? args.id
      : typeof args.stockId === 'string'
        ? args.stockId
        : undefined;
  switch (step.capability) {
    case 'production.start': {
      const production = id === undefined ? undefined : productionOf(state, id);
      if (!production || !production.workers.includes(actorId))
        return fail('state-drifted', {
          productionId: id ?? null,
          missing: production === undefined,
        });
      const window = materialProductionWorkWindow(state.world.materials!, production);
      if (!window) return fail('refused:production-not-startable', { productionId: id });
      fill.expectedRevision = production.revision;
      fill.until = now + window.maximumDurationMs;
      break;
    }
    case 'production.gather': {
      const sourceId = typeof args.sourceId === 'string' ? args.sourceId : '';
      const source = sourceOf(state, sourceId);
      if (!source) return fail('state-drifted', { sourceId, missing: true });
      fill.sourceRevision = source.revision;
      if (id !== undefined) {
        const stock = stockOf(state, id);
        if (!stock || !personallyControls(stock, actorId))
          return fail('state-drifted', { stockId: id, missing: stock === undefined });
        fill.expectedRevision = stock.revision;
      }
      break;
    }
    case 'production.create':
    case 'stocks.deposit':
    case 'stocks.withdraw': {
      if (id === undefined) break;
      const stock = stockOf(state, id);
      if (!stock) return fail('state-drifted', { stockId: id, missing: true });
      if (!personallyControls(stock, actorId))
        return fail('state-drifted', { stockId: id, controller: effectiveController(stock) });
      fill.expectedRevision = stock.revision;
      break;
    }
    default:
      break;
  }
  return { ok: true, fill };
}
