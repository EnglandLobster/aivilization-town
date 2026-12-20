/**
 * `outside-port-v3` execution (Track D): the deterministic reference-price path, the landed
 * two-sided price, and the per-good per-direction daily depth. The contract in
 * `outsidePortV3.ts` says what a port *is*; this file says how one day's price and one trade are
 * decided. Everything is a pure function of the definition terms, an audit seed and the day
 * index: no clock, no environment, no random source the caller cannot replay.
 */
import { createSeededRandom, roundCents } from '@aivilization/sim-core';
import {
  portFreightPerUnit,
  portUnitPrice,
  type OutsidePortV3Terms,
  type PortGoodTerms,
} from './outsidePortV3';

/** One simulated day of depth and reference-price evolution. */
export const PORT_DAY_MS = 86_400_000;

const EPSILON = 1e-9;

export type PortTradeDirection = 'import' | 'export';

/** Depth used today, keyed by commodity then direction. */
export type PortDepthUsage = Readonly<
  Record<string, Readonly<Partial<Record<PortTradeDirection, number>>>>
>;

export type PortTradeQuote = {
  readonly commodity: string;
  readonly direction: PortTradeDirection;
  readonly quantity: number;
  readonly referencePrice: number;
  readonly unitPrice: number;
  readonly freight: number;
  readonly total: number;
  readonly day: number;
  readonly depthRemaining: number;
};

export type PortTradeDecision =
  | { readonly accepted: true; readonly quote: PortTradeQuote }
  | {
      readonly accepted: false;
      readonly reason: 'invalid-quantity' | 'unknown-good' | 'depth-exceeded';
      readonly detail: string;
      /** The depth that would still be allowed today, on rejection. */
      readonly remaining: number;
    };

/** The zero-based simulated day an instant falls in. */
export function portDayOf(at: number): number {
  if (!Number.isFinite(at) || at < 0) throw new Error('invalid-port-instant');
  return Math.floor(at / PORT_DAY_MS);
}

/** The port terms of one commodity, or `undefined` when the port does not trade it. */
export function portGoodOf(
  terms: OutsidePortV3Terms,
  commodity: string,
): PortGoodTerms | undefined {
  return terms.goods.find((good) => good.commodity === commodity);
}

/**
 * The bounded, mean-reverting daily reference path. Day 0 is the definition's reference price;
 * each later day pulls toward the reference by `meanReversion` and adds a seeded shock whose
 * magnitude is at most `volatility × referencePrice`, clamped into `[min, max]`.
 *
 * Seeding is `${seed}:${commodity}` through the shared deterministic generator, so the same
 * definition seed and commodity produce the same byte-identical series on every machine and
 * after every restart. `days = 0` returns an empty series.
 */
export function portReferencePriceSeries(
  good: PortGoodTerms,
  seed: string,
  days: number,
): number[] {
  if (typeof seed !== 'string' || seed.length === 0) throw new Error('invalid-port-seed');
  if (!Number.isSafeInteger(days) || days < 0) throw new Error('invalid-port-days');
  const random = createSeededRandom(`${seed}:${good.commodity}`);
  const prices: number[] = [];
  let current = good.path.referencePrice;
  for (let day = 0; day < days; day += 1) {
    prices.push(current);
    const shock = (random.nextFloat() * 2 - 1) * good.path.volatility * good.path.referencePrice;
    const pulled = current + good.path.meanReversion * (good.path.referencePrice - current) + shock;
    current = Math.min(good.path.max, Math.max(good.path.min, pulled));
  }
  return prices;
}

/** The reference price on one day, recomputed deterministically from day 0. */
export function portReferencePriceAt(good: PortGoodTerms, seed: string, day: number): number {
  if (!Number.isSafeInteger(day) || day < 0) throw new Error('invalid-port-day');
  const series = portReferencePriceSeries(good, seed, day + 1);
  return series[day]!;
}

/** How much of one direction remains today for a commodity. */
export function portDepthRemaining(
  good: PortGoodTerms,
  direction: PortTradeDirection,
  usage: PortDepthUsage,
): number {
  const depth = direction === 'import' ? good.dailyImportDepth : good.dailyExportDepth;
  const used = usage[good.commodity]?.[direction] ?? 0;
  if (!Number.isFinite(used) || used < 0) throw new Error('invalid-port-depth-usage');
  return Math.max(0, depth - used);
}

/** The depth usage after accepting `quantity`; never exceeds the day's depth. */
export function addPortDepthUsage(
  usage: PortDepthUsage,
  commodity: string,
  direction: PortTradeDirection,
  quantity: number,
): PortDepthUsage {
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('invalid-port-quantity');
  const current = usage[commodity] ?? {};
  return {
    ...usage,
    [commodity]: {
      ...current,
      [direction]: (current[direction] ?? 0) + quantity,
    },
  };
}

export type PortExportOverride = {
  readonly unitPriceCents: number;
  readonly dailyDepth: number;
};

/**
 * Decides one trade. The price always comes from the day's reference price and the definition's
 * freight and markup; depth is checked before any quantity is accepted, so a rejected trade
 * changes nothing and tells the caller what remains.
 *
 * When `exportOverride` is supplied for an export (e.g. an active Outside World Node 0 demand
 * wave), the override can raise the export price and daily depth while enforcing the strict
 * anti-arbitrage ceiling (`<= Math.max(baseExport, Math.floor(importPrice * 0.98))`).
 */
export function decidePortTrade(input: {
  readonly terms: OutsidePortV3Terms;
  readonly commodity: string;
  readonly direction: PortTradeDirection;
  readonly quantity: number;
  readonly referencePrice: number;
  readonly usage: PortDepthUsage;
  readonly at: number;
  readonly exportOverride?: PortExportOverride;
}): PortTradeDecision {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0)
    return {
      accepted: false,
      reason: 'invalid-quantity',
      detail: `quantity ${String(input.quantity)} is not a positive finite number`,
      remaining: 0,
    };
  const good = portGoodOf(input.terms, input.commodity);
  if (good === undefined)
    return {
      accepted: false,
      reason: 'unknown-good',
      detail: `the port does not trade ${input.commodity}`,
      remaining: 0,
    };
  const override = input.direction === 'export' ? input.exportOverride : undefined;
  const effectiveDailyCap =
    override !== undefined && Number.isFinite(override.dailyDepth)
      ? Math.max(good.dailyExportDepth, override.dailyDepth)
      : input.direction === 'import'
        ? good.dailyImportDepth
        : good.dailyExportDepth;
  const used = input.usage[good.commodity]?.[input.direction] ?? 0;
  if (!Number.isFinite(used) || used < 0) throw new Error('invalid-port-depth-usage');
  const remaining = Math.max(0, effectiveDailyCap - used);
  if (input.quantity - remaining > EPSILON)
    return {
      accepted: false,
      reason: 'depth-exceeded',
      detail:
        `${input.direction} depth for ${input.commodity} is ${remaining} today ` +
        `(daily cap ${effectiveDailyCap}); ` +
        `requested ${input.quantity}`,
      remaining,
    };
  const baseUnitPrice = portUnitPrice(input.terms, good, input.direction, input.referencePrice);
  const unitPrice = (() => {
    if (override === undefined || !Number.isFinite(override.unitPriceCents)) return baseUnitPrice;
    const importUnitPrice = portUnitPrice(input.terms, good, 'import', input.referencePrice);
    const antiArbitrageCap = Math.max(baseUnitPrice, Math.floor(importUnitPrice * 0.98));
    return Math.min(antiArbitrageCap, Math.max(baseUnitPrice, Math.round(override.unitPriceCents)));
  })();
  return {
    accepted: true,
    quote: {
      commodity: input.commodity,
      direction: input.direction,
      quantity: input.quantity,
      referencePrice: input.referencePrice,
      unitPrice,
      freight: portFreightPerUnit(input.terms, good),
      total: roundCents(unitPrice * input.quantity),
      day: portDayOf(input.at),
      depthRemaining: remaining - input.quantity,
    },
  };
}

/**
 * One period of trading as a pure fold: the reference price of each day and the depth used that
 * day. `at` boundaries are whole days from the port epoch. This is the shape a replay or a
 * monthly import table folds; the caller never has to remember a mutable "today".
 */
export type PortDayState = {
  readonly day: number;
  readonly usage: PortDepthUsage;
};

export function initialPortDayState(at: number): PortDayState {
  return { day: portDayOf(at), usage: {} };
}

/** Rolls a day state to `at`, clearing depth when the day changed and never going backwards. */
export function rollPortDayState(state: PortDayState, at: number): PortDayState {
  const day = portDayOf(at);
  if (day < state.day) throw new Error('port-day-went-backwards');
  return day === state.day ? state : { day, usage: {} };
}
