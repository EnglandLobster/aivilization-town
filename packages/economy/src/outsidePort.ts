import { createSeededRandom, roundCents } from '@aivilization/sim-core';

/**
 * `outside-port` contract and execution: the outside as a priced counterparty per commodity.
 * Each good has a replayable reference-price path, a two-sided markup, a unit weight and a port
 * distance (freight), and a per-direction daily depth. Pure function of the definition terms, an
 * audit seed and the day index.
 */

export const OUTSIDE_PORT_VERSION = 'outside-port-v3' as const;
export type OutsidePortVersion = typeof OUTSIDE_PORT_VERSION;

/** The bounded, mean-reverting reference path seeded from the definition. */
export type PortReferencePricePath = {
  readonly referencePrice: number;
  readonly meanReversion: number;
  readonly volatility: number;
  readonly min: number;
  readonly max: number;
};

/** One good's port terms. */
export type PortGoodTerms = {
  readonly commodity: string;
  readonly unitWeightKg: number;
  readonly path: PortReferencePricePath;
  readonly importMarkup: number;
  readonly exportDiscount: number;
  readonly dailyImportDepth: number;
  readonly dailyExportDepth: number;
};

/** The whole port's terms. */
export type OutsidePortTerms = {
  readonly version: OutsidePortVersion;
  readonly currency: string;
  readonly portDistanceKm: number;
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

export function assertOutsidePortTerms(terms: OutsidePortTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-port-terms:shape');
  if (terms.version !== OUTSIDE_PORT_VERSION)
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

export function portFreightPerUnit(terms: OutsidePortTerms, good: PortGoodTerms): number {
  return good.unitWeightKg * terms.portDistanceKm * terms.freightPerKgKm;
}

export function portUnitPrice(
  terms: OutsidePortTerms,
  good: PortGoodTerms,
  direction: 'import' | 'export',
  referencePrice: number,
): number {
  const freight = portFreightPerUnit(terms, good);
  return direction === 'import'
    ? referencePrice * (1 + good.importMarkup) + freight
    : Math.max(0, referencePrice * (1 - good.exportDiscount) - freight);
}

export const PORT_DAY_MS = 86_400_000;
const EPSILON = 1e-9;

export type PortTradeDirection = 'import' | 'export';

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
      readonly remaining: number;
    };

export function portDayOf(at: number): number {
  if (!Number.isFinite(at) || at < 0) throw new Error('invalid-port-instant');
  return Math.floor(at / PORT_DAY_MS);
}

export function portGoodOf(terms: OutsidePortTerms, commodity: string): PortGoodTerms | undefined {
  return terms.goods.find((good) => good.commodity === commodity);
}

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

export function portReferencePriceAt(good: PortGoodTerms, seed: string, day: number): number {
  if (!Number.isSafeInteger(day) || day < 0) throw new Error('invalid-port-day');
  const series = portReferencePriceSeries(good, seed, day + 1);
  return series[day]!;
}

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

export function decidePortTrade(input: {
  readonly terms: OutsidePortTerms;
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

export type PortDayState = {
  readonly day: number;
  readonly usage: PortDepthUsage;
};

export function initialPortDayState(at: number): PortDayState {
  return { day: portDayOf(at), usage: {} };
}

export function rollPortDayState(state: PortDayState, at: number): PortDayState {
  const day = portDayOf(at);
  if (day < state.day) throw new Error('port-day-went-backwards');
  return day === state.day ? state : { day, usage: {} };
}

// -----------------------------------------------------------------------------
// Compile-bridge aliases for Track D2 (remove once world/content drop V3 names)
// -----------------------------------------------------------------------------
export const OUTSIDE_PORT_V3_VERSION = OUTSIDE_PORT_VERSION;
export type OutsidePortV3Version = OutsidePortVersion;
export type OutsidePortV3Terms = OutsidePortTerms;
export const assertOutsidePortV3Terms = assertOutsidePortTerms;
