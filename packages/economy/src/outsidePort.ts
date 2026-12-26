import { createSeededRandom, roundCents } from '@aivilization/sim-core';
import type { GoodSupport } from './outsideSupport';

/**
 * `outside-port` contract and execution: the outside as a priced counterparty per commodity.
 * Each good has a replayable reference-price path, a two-sided markup, a unit weight and a port
 * distance (freight), and a per-direction daily depth. What the town trades moves the price, and
 * the outside collects some goods for more. Pure function of the terms, a seed, the town's book with
 * the port and the instant.
 */

export const OUTSIDE_PORT_VERSION = 'outside-port' as const;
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

/**
 * How the outside's price follows what the town takes: a town that bought a tenth of what the
 * outside has for it, day after day, pays a tenth more; one that sold a tenth of what the outside
 * wants gets a tenth less. Buying never raises what the outside pays, and selling never lowers what
 * it asks, so nobody can move the price and trade against it.
 */
export type PortPriceDriftTerms = {
  /** The days before today the price looks back on; without trade it is back after them. */
  readonly days: number;
  /** The furthest the price goes from the reference, as a share of it. */
  readonly most: number;
};

/** Buyers from outside who collect some kinds of goods for a while, more of them and dearer. */
export type OutsideBuyingTerms = {
  readonly hours: number;
  /** How many of the kinds are collected at a time, and while the town is being rescued. */
  readonly kindsAtOnce: number;
  readonly kindsAtOnceInRescue: number;
  /** At full support: how much more than a common day's, and how much dearer. */
  readonly moreDepth: number;
  readonly dearer: number;
  readonly kinds: readonly {
    readonly id: string;
    readonly label: string;
    readonly commodities: readonly string[];
  }[];
};

/** Visitors who come to the town's counters after a day whose trade drained the town. */
export type OutsideRescueTerms = {
  /** The share of the town's money one day's trade may carry off before they come. */
  readonly drainShare: number;
  readonly visitors: number;
  readonly atMinute: number;
  /** What they pay at most over the port's reference price. */
  readonly mostOverReference: number;
  /** What each of them has to spend in town, by what it is for, and the goods that are that. */
  readonly spending: readonly {
    readonly what: string;
    readonly cents: number;
    readonly commodities: readonly string[];
    /** Food made here by a recipe of somebody's own is that too. */
    readonly madeFood?: true;
  }[];
};

/** When the extra buying of one good is taken back, and when it is given again. */
export type OutsideWeaningTerms = {
  readonly step: number;
  /** Rounds in a row the town has to supply itself before a step is taken. */
  readonly rounds: number;
  /** Of what the town took, how much has to be its own. */
  readonly ownShare: number;
  /** Of what was made here, how much the town itself has to have taken. */
  readonly takenShare: number;
  /** Of the round before's need, how much there has to be still. */
  readonly needHeld: number;
};

/** The whole port's terms. */
export type OutsidePortTerms = {
  readonly version: OutsidePortVersion;
  readonly currency: string;
  readonly portDistanceKm: number;
  /** How fast a lorry comes from there to the edge of the town. */
  readonly lorryKmPerHour: number;
  readonly freightPerKgKm: number;
  readonly goods: readonly PortGoodTerms[];
  readonly drift: PortPriceDriftTerms;
  readonly buying: OutsideBuyingTerms;
  readonly rescue: OutsideRescueTerms;
  readonly weaning: OutsideWeaningTerms;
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

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const below1 = (value: unknown): value is number => fraction(value) && value < 1;

/** When goods ordered at the port now are at the edge of the town. */
export const portGateAt = (
  { portDistanceKm, lorryKmPerHour }: Pick<OutsidePortTerms, 'portDistanceKm' | 'lorryKmPerHour'>,
  at: number,
): number => at + Math.round((portDistanceKm / lorryKmPerHour) * 3_600_000);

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
  if (!positive(terms.lorryKmPerHour)) throw new Error('invalid-port-terms:lorry');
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
  const { drift, buying, rescue, weaning } = terms;
  if (!isRecord(drift) || !count(drift.days) || drift.days > PORT_BOOK_DAYS || !below1(drift.most))
    throw new Error('invalid-port-terms:drift');
  if (
    !isRecord(buying) ||
    !positive(buying.hours) ||
    !count(buying.kindsAtOnce) ||
    !count(buying.kindsAtOnceInRescue) ||
    !finiteNonNegative(buying.moreDepth) ||
    !finiteNonNegative(buying.dearer) ||
    !isArrayOf(buying.kinds)
  )
    throw new Error('invalid-port-terms:buying');
  if (
    !isRecord(rescue) ||
    !fraction(rescue.drainShare) ||
    !count(rescue.visitors) ||
    !finiteNonNegative(rescue.atMinute) ||
    rescue.atMinute >= 1440 ||
    !finiteNonNegative(rescue.mostOverReference) ||
    !isArrayOf<OutsideRescueTerms['spending'][number]>(rescue.spending) ||
    !rescue.spending.every(
      (one) => isRecord(one) && positive(one['cents']) && isArrayOf(one['commodities']),
    )
  )
    throw new Error('invalid-port-terms:rescue');
  if (
    !isRecord(weaning) ||
    !fraction(weaning.step) ||
    weaning.step === 0 ||
    !count(weaning.rounds) ||
    !fraction(weaning.ownShare) ||
    !fraction(weaning.takenShare) ||
    !fraction(weaning.needHeld)
  )
    throw new Error('invalid-port-terms:weaning');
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

/** One day's trade in one good: with the outside, and with the other towns. */
export type PortGoodDay = Readonly<
  Partial<Record<PortTradeDirection | 'fromTowns' | 'toTowns', number>>
>;
export type PortDay = {
  readonly day: number;
  readonly goods: Readonly<Record<string, PortGoodDay>>;
};

/**
 * What the port remembers of the town: the last days' trade, how much extra support each good
 * still has, and whether the town is being rescued. Every price and every remaining quantity is
 * read from it, by whoever asks and by the settlement alike.
 */
export type PortBook = {
  /** Oldest first; a day without trade has no entry. */
  readonly days: readonly PortDay[];
  /** A good without an entry has all of the support. */
  readonly support: Readonly<Record<string, GoodSupport>>;
  readonly rescue: boolean;
  /** The midnight up to which its days were looked at. */
  readonly reviewedAt?: number;
};

/** Days the book keeps: enough for any `drift.days` and for a look back at yesterday. */
export const PORT_BOOK_DAYS = 7;

/** A new town has all of the support there is. */
export const NEW_PORT_BOOK: PortBook = { days: [], support: {}, rescue: true };

/** One town's outside: its terms, the seed of its price paths, and its book. */
export type OutsidePort = {
  readonly terms: OutsidePortTerms;
  readonly seed: string;
  readonly book: PortBook;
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

export const portTradeOn = (book: PortBook, day: number, commodity: string): PortGoodDay =>
  book.days.find((one) => one.day === day)?.goods[commodity] ?? {};

/** The book after one more trade. */
export function withPortTrade(
  book: PortBook,
  trade: {
    readonly commodity: string;
    readonly direction: keyof PortGoodDay;
    readonly quantity: number;
    readonly at: number;
  },
): PortBook {
  const { commodity, direction, quantity } = trade;
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('invalid-port-quantity');
  const day = portDayOf(trade.at);
  const goods = book.days.find((one) => one.day === day)?.goods ?? {};
  const before = goods[commodity] ?? {};
  const traded: PortDay = {
    day,
    goods: {
      ...goods,
      [commodity]: { ...before, [direction]: (before[direction] ?? 0) + quantity },
    },
  };
  const latest = Math.max(day, book.days.at(-1)?.day ?? 0);
  return {
    ...book,
    days: [...book.days.filter((one) => one.day !== day), traded]
      .filter((one) => one.day >= latest - PORT_BOOK_DAYS)
      .sort((a, b) => a.day - b.day),
  };
}

/** How far the town's own trade has moved a price today, as a share of the reference. */
function driftOf(
  port: OutsidePort,
  good: PortGoodTerms,
  direction: PortTradeDirection,
  day: number,
): number {
  const { days, most } = port.terms.drift;
  let bought = 0;
  for (const one of port.book.days) {
    if (one.day >= day || one.day < day - days) continue;
    const trade = one.goods[good.commodity];
    bought += (trade?.import ?? 0) - (trade?.export ?? 0);
  }
  const perDay = (direction === 'import' ? bought : -bought) / days;
  const depth = direction === 'import' ? good.dailyImportDepth : good.dailyExportDepth;
  const moved = Math.min(most, Math.max(0, perDay / depth));
  return direction === 'import' ? moved : -moved;
}

export const supportOf = (book: PortBook, commodity: string): number =>
  book.support[commodity]?.share ?? 1;

export type OutsideBuying = { readonly label: string; readonly until: number };

/** Who outside collects this good now, if anybody. */
function collectedNow(port: OutsidePort, commodity: string, at: number): OutsideBuying | undefined {
  const { buying } = port.terms;
  const periodMs = buying.hours * 3_600_000;
  const period = Math.floor(at / periodMs);
  const random = createSeededRandom(`${port.seed}:outside-buying:${period}`);
  const kinds = [...buying.kinds];
  for (let last = kinds.length - 1; last > 0; last -= 1) {
    const other = Math.floor(random.nextFloat() * (last + 1));
    [kinds[last], kinds[other]] = [kinds[other]!, kinds[last]!];
  }
  const kind = kinds
    .slice(0, port.book.rescue ? buying.kindsAtOnceInRescue : buying.kindsAtOnce)
    .find((one) => one.commodities.includes(commodity));
  return kind === undefined ? undefined : { label: kind.label, until: (period + 1) * periodMs };
}

/** What the outside asks or pays for one unit now, and how much more it trades today. */
export type PortQuote = {
  readonly commodity: string;
  readonly direction: PortTradeDirection;
  readonly day: number;
  /** The reference of the day, moved by what the town traded. */
  readonly referencePrice: number;
  readonly unitPrice: number;
  /** What a unit would be had the town not traded in the last days. */
  readonly usualUnitPrice: number;
  readonly freight: number;
  readonly remaining: number;
  /** Somebody outside collects this good now, for more and dearer. */
  readonly collected?: OutsideBuying;
};

export function portQuote(
  port: OutsidePort,
  commodity: string,
  direction: PortTradeDirection,
  at: number,
): PortQuote | undefined {
  const { terms, seed, book } = port;
  const good = portGoodOf(terms, commodity);
  if (good === undefined) return undefined;
  const day = portDayOf(at);
  const reference = portReferencePriceAt(good, seed, day);
  const moved = reference * (1 + driftOf(port, good, direction, day));
  const plain = portUnitPrice(terms, good, direction, moved);
  const support = direction === 'export' ? supportOf(book, commodity) : 0;
  const collected = support > 0 ? collectedNow(port, commodity, at) : undefined;
  // Never as much as the outside asks for the same good, whatever the town has bought.
  const ceiling = Math.floor(portUnitPrice(terms, good, 'import', reference) * 0.98);
  const unitPrice =
    collected === undefined
      ? plain
      : Math.max(plain, Math.min(ceiling, plain * (1 + terms.buying.dearer * support)));
  // Nobody outside comes for what is not worth its haul: sand from a town far from the border.
  if (direction === 'export' && !(unitPrice > 0)) return undefined;
  const depth =
    direction === 'import'
      ? good.dailyImportDepth
      : good.dailyExportDepth *
        (collected === undefined ? 1 : 1 + terms.buying.moreDepth * support);
  return {
    commodity,
    direction,
    day,
    referencePrice: moved,
    unitPrice,
    usualUnitPrice: portUnitPrice(terms, good, direction, reference),
    freight: portFreightPerUnit(terms, good),
    remaining: Math.max(0, depth - (portTradeOn(book, day, commodity)[direction] ?? 0)),
    ...(collected === undefined ? {} : { collected }),
  };
}

export type PortTradeDecision =
  | {
      readonly accepted: true;
      readonly quote: PortQuote & { readonly quantity: number; readonly total: number };
    }
  | {
      readonly accepted: false;
      readonly reason: 'invalid-quantity' | 'unknown-good' | 'depth-exceeded';
      readonly remaining: number;
    };

export function decidePortTrade(
  port: OutsidePort,
  trade: {
    readonly commodity: string;
    readonly direction: PortTradeDirection;
    readonly quantity: number;
    readonly at: number;
  },
): PortTradeDecision {
  const { commodity, direction, quantity, at } = trade;
  if (!Number.isFinite(quantity) || quantity <= 0)
    return { accepted: false, reason: 'invalid-quantity', remaining: 0 };
  const quote = portQuote(port, commodity, direction, at);
  if (quote === undefined) return { accepted: false, reason: 'unknown-good', remaining: 0 };
  if (quantity - quote.remaining > EPSILON)
    return { accepted: false, reason: 'depth-exceeded', remaining: quote.remaining };
  return {
    accepted: true,
    quote: { ...quote, quantity, total: roundCents(quote.unitPrice * quantity) },
  };
}
