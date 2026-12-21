import {
  createSeededRandom,
  roundCents,
} from '@aivilization/sim-core';

// --- from outsidePortV3.ts ---
/**
 * `outside-port-v3` contract (W1.1): the outside as a priced counterparty per commodity, replacing
 * the AMM "market pool as outside". Each good has a replayable reference-price path, a two-sided
 * markup, a unit weight and a port distance (freight), and a per-direction daily depth.
 *
 * Contract only: the pricing function, path generation and settlement belong to a later track.
 * Old towns keep `external-trade-v1/v2`; this contract is absent from every pre-W1 definition.
 */

export const OUTSIDE_PORT_V3_VERSION = 'outside-port-v3' as const;
export type OutsidePortV3Version = typeof OUTSIDE_PORT_V3_VERSION;

/** The bounded, mean-reverting reference path seeded from the definition. */
export type PortReferencePricePath = {
  readonly referencePrice: number;
  /** Pull back toward the reference per day, in (0, 1]. */
  readonly meanReversion: number;
  /** Fractional daily volatility of the path. */
  readonly volatility: number;
  readonly min: number;
  readonly max: number;
};

/** One good's port terms. */
export type PortGoodTerms = {
  readonly commodity: string;
  /** Freight is charged per kilogram of the good's unit weight. */
  readonly unitWeightKg: number;
  readonly path: PortReferencePricePath;
  /** Added to the reference on import, as a fraction of the reference. */
  readonly importMarkup: number;
  /** Subtracted from the reference on export, as a fraction of the reference. */
  readonly exportDiscount: number;
  /** Most quantity one day may import. */
  readonly dailyImportDepth: number;
  /** Most quantity one day may export. */
  readonly dailyExportDepth: number;
};

/** The whole port's terms. */
export type OutsidePortV3Terms = {
  readonly version: OutsidePortV3Version;
  readonly currency: string;
  /** One-way distance from the town gate to the port, in kilometres (freight basis). */
  readonly portDistanceKm: number;
  /** Freight cost per kilogram-kilometre. */
  readonly freightPerKgKm: number;
  readonly goods: readonly PortGoodTerms[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const positive = (value: unknown): value is number => finiteNonNegative(value) && value > 0;

const fraction = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

/** Throws `invalid-port-path:<detail>`. */
export function assertPortReferencePricePath(path: PortReferencePricePath): void {
  if (!isRecord(path)) throw new Error('invalid-port-path:shape');
  if (!positive(path.referencePrice)) throw new Error('invalid-port-path:reference');
  if (!fraction(path.meanReversion)) throw new Error('invalid-port-path:mean-reversion');
  if (!fraction(path.volatility)) throw new Error('invalid-port-path:volatility');
  if (!positive(path.min) || !positive(path.max) || path.min > path.max)
    throw new Error('invalid-port-path:bounds');
  if (path.referencePrice < path.min || path.referencePrice > path.max)
    throw new Error('invalid-port-path:reference-outside-bounds');
}

/** Throws `invalid-port-good:<detail>`. */
export function assertPortGoodTerms(terms: PortGoodTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-port-good:shape');
  if (!isName(terms.commodity)) throw new Error('invalid-port-good:commodity');
  if (!positive(terms.unitWeightKg)) throw new Error('invalid-port-good:unit-weight');
  assertPortReferencePricePath(terms.path);
  if (!fraction(terms.importMarkup)) throw new Error('invalid-port-good:import-markup');
  if (!fraction(terms.exportDiscount)) throw new Error('invalid-port-good:export-discount');
  if (!positive(terms.dailyImportDepth)) throw new Error('invalid-port-good:import-depth');
  if (!positive(terms.dailyExportDepth)) throw new Error('invalid-port-good:export-depth');
}

/** Throws `invalid-port-terms:<detail>`. */
export function assertOutsidePortV3Terms(terms: OutsidePortV3Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-port-terms:shape');
  if (terms.version !== OUTSIDE_PORT_V3_VERSION)
    throw new Error(`invalid-port-terms:version:${String(terms.version)}`);
  if (!isName(terms.currency)) throw new Error('invalid-port-terms:currency');
  if (!finiteNonNegative(terms.portDistanceKm)) throw new Error('invalid-port-terms:distance');
  if (!finiteNonNegative(terms.freightPerKgKm)) throw new Error('invalid-port-terms:freight');
  if (!isArrayOf<PortGoodTerms>(terms.goods) || terms.goods.length === 0)
    throw new Error('invalid-port-terms:goods');
  const commodities = new Set<string>();
  for (const good of terms.goods) {
    try {
      assertPortGoodTerms(good);
    } catch (error) {
      throw new Error(
        `invalid-port-terms:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (commodities.has(good.commodity))
      throw new Error(`invalid-port-terms:duplicate-good:${good.commodity}`);
    commodities.add(good.commodity);
  }
}

/** Freight for one unit of a good over the port distance. */
export function portFreightPerUnit(terms: OutsidePortV3Terms, good: PortGoodTerms): number {
  return good.unitWeightKg * terms.portDistanceKm * terms.freightPerKgKm;
}

/**
 * The landed price of one unit at the town gate: reference plus import markup plus freight on
 * import, or reference minus export discount minus freight on export. Pure arithmetic; a negative
 * export price is clamped at zero (never a payment to export).
 */
export function portUnitPrice(
  terms: OutsidePortV3Terms,
  good: PortGoodTerms,
  direction: 'import' | 'export',
  referencePrice: number,
): number {
  const freight = portFreightPerUnit(terms, good);
  return direction === 'import'
    ? referencePrice * (1 + good.importMarkup) + freight
    : Math.max(0, referencePrice * (1 - good.exportDiscount) - freight);
}

// --- from outsidePortV3Execution.ts ---
/**
 * `outside-port-v3` execution (Track D): the deterministic reference-price path, the landed
 * two-sided price, and the per-good per-direction daily depth. The contract in
 * `outsidePortV3.ts` says what a port *is*; this file says how one day's price and one trade are
 * decided. Everything is a pure function of the definition terms, an audit seed and the day
 * index: no clock, no environment, no random source the caller cannot replay.
 */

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
