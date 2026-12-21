/**
 * `regenerating-stock-v1`: the regeneration law and the natural-stock reading (RFC W2b §4 D13).
 *
 * The law is a monotone piecewise-linear curve with a real collapse threshold: below
 * `criticalStock` daily recovery is zero. It changes only through committed harvests and the law's
 * own daily settlement. The existing `renewableResources.ts` and its planner path stay untouched.
 *
 * Types, version constants and structural validators only.
 */

export const REGENERATING_STOCK_VERSION = 'regenerating-stock-v1' as const;
export type RegeneratingStockVersion = typeof REGENERATING_STOCK_VERSION;

/** One segment of the monotone recovery curve (stock at or above `fromStock`). */
export type RegenerationSegment = {
  readonly fromStock: number;
  readonly dailyRecovery: number;
};

export type RegeneratingStockLaw = {
  readonly version: typeof REGENERATING_STOCK_VERSION;
  readonly lawId: string;
  readonly carryingCapacity: number;
  readonly criticalStock: number;
  readonly segments: readonly RegenerationSegment[];
  /** Yield per unit of effort falls as the stock approaches zero. */
  readonly maxDailyEffortYield: number;
};

/** A survey is a short on-site process; the reading belongs to the surveyor and their chosen scope. */
export type NaturalStockSurvey = {
  readonly version: typeof REGENERATING_STOCK_VERSION;
  readonly surveyId: string;
  readonly parcelId: string;
  readonly commodity: string;
  readonly stock: number;
  readonly surveyedBy: string;
  readonly at: number;
  readonly visibility: 'private' | 'member-scope' | 'public';
};

export type RegeneratingStockTerms = {
  readonly version: typeof REGENERATING_STOCK_VERSION;
  readonly laws: readonly RegeneratingStockLaw[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-regenerating-stock-law:<detail>`. */
export function assertRegeneratingStockLaw(law: RegeneratingStockLaw): void {
  if (!isRecord(law)) throw new Error('invalid-regenerating-stock-law:shape');
  if (law.version !== REGENERATING_STOCK_VERSION)
    throw new Error('invalid-regenerating-stock-law:version');
  if (!isName(law.lawId)) throw new Error('invalid-regenerating-stock-law:id');
  if (!isAmount(law.carryingCapacity) || law.carryingCapacity <= 0)
    throw new Error('invalid-regenerating-stock-law:capacity');
  if (!isAmount(law.criticalStock) || law.criticalStock > law.carryingCapacity)
    throw new Error('invalid-regenerating-stock-law:critical');
  if (!isAmount(law.maxDailyEffortYield))
    throw new Error('invalid-regenerating-stock-law:effort-yield');
  if (!isArrayOf(law.segments) || law.segments.length === 0)
    throw new Error('invalid-regenerating-stock-law:segments');
  let previous = -1;
  for (const [index, segment] of law.segments.entries()) {
    if (!isAmount(segment.fromStock) || segment.fromStock < law.criticalStock)
      throw new Error(`invalid-regenerating-stock-law:segment:${index}`);
    if (!isAmount(segment.dailyRecovery))
      throw new Error(`invalid-regenerating-stock-law:recovery:${index}`);
    if (segment.fromStock <= previous)
      throw new Error(`invalid-regenerating-stock-law:order:${index}`);
    previous = segment.fromStock;
  }
}

/** Throws `invalid-regenerating-stock-terms:<detail>`. */
export function assertRegeneratingStockTerms(terms: RegeneratingStockTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-regenerating-stock-terms:shape');
  if (terms.version !== REGENERATING_STOCK_VERSION)
    throw new Error('invalid-regenerating-stock-terms:version');
  if (!isArrayOf(terms.laws) || terms.laws.length === 0)
    throw new Error('invalid-regenerating-stock-terms:laws');
  const ids = new Set<string>();
  for (const law of terms.laws) {
    assertRegeneratingStockLaw(law);
    if (ids.has(law.lawId))
      throw new Error(`invalid-regenerating-stock-terms:duplicate:${law.lawId}`);
    ids.add(law.lawId);
  }
}

/** Throws `invalid-natural-stock-survey:<detail>`. */
export function assertNaturalStockSurvey(survey: NaturalStockSurvey): void {
  if (!isRecord(survey)) throw new Error('invalid-natural-stock-survey:shape');
  if (survey.version !== REGENERATING_STOCK_VERSION)
    throw new Error('invalid-natural-stock-survey:version');
  for (const [field, value] of [
    ['survey', survey.surveyId],
    ['parcel', survey.parcelId],
    ['commodity', survey.commodity],
    ['surveyor', survey.surveyedBy],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-natural-stock-survey:${field}`);
  if (!isAmount(survey.stock)) throw new Error('invalid-natural-stock-survey:stock');
  if (!isTime(survey.at)) throw new Error('invalid-natural-stock-survey:at');
  if (!['private', 'member-scope', 'public'].includes(survey.visibility))
    throw new Error('invalid-natural-stock-survey:visibility');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

/**
 * One day of the law. Below `criticalStock` recovery is exactly zero, so a stock that falls below
 * the threshold really collapses. Above it the first segment whose `fromStock` is at or below the
 * current stock sets the recovery; the carrying capacity is a hard ceiling.
 */
export function dailyRegeneration(law: RegeneratingStockLaw, stock: number): number {
  assertRegeneratingStockLaw(law);
  if (!Number.isFinite(stock) || stock < 0) throw new Error('invalid-regenerating-stock:stock');
  if (stock < law.criticalStock) return 0;
  if (stock >= law.carryingCapacity) return 0;
  let recovery = 0;
  for (const segment of law.segments)
    if (segment.fromStock <= stock) recovery = segment.dailyRecovery;
  return Math.min(recovery, law.carryingCapacity - stock);
}

/** The stock after one law day. */
export function regenerateOneDay(law: RegeneratingStockLaw, stock: number): number {
  return Math.min(law.carryingCapacity, stock + dailyRegeneration(law, stock));
}

/**
 * The stock after `days` days with optional committed harvests per day. Every day is applied in
 * order because regeneration depends on the current stock; a whole-span call and per-day calls are
 * therefore identical by construction.
 */
export function settleRegeneratingStock(input: {
  readonly law: RegeneratingStockLaw;
  readonly openingStock: number;
  readonly days: number;
  readonly harvestByDay?: readonly number[];
}): { readonly stock: number; readonly harvested: number } {
  if (!Number.isSafeInteger(input.days) || input.days < 0)
    throw new Error('invalid-regenerating-stock:days');
  let stock = input.openingStock;
  let harvested = 0;
  for (let day = 0; day < input.days; day += 1) {
    stock = regenerateOneDay(input.law, stock);
    const planned = input.harvestByDay?.[day] ?? 0;
    if (!Number.isFinite(planned) || planned < 0)
      throw new Error('invalid-regenerating-stock:harvest');
    const taken = Math.min(stock, planned);
    stock -= taken;
    harvested += taken;
  }
  return { stock, harvested };
}

/** The yield one unit of effort wins at this stock; it falls with the stock and never exceeds it. */
export function effortYield(law: RegeneratingStockLaw, stock: number, effort: number): number {
  assertRegeneratingStockLaw(law);
  if (!Number.isFinite(effort) || effort < 0) throw new Error('invalid-regenerating-stock:effort');
  if (stock <= 0 || law.carryingCapacity <= 0) return 0;
  const proportional = stock / law.carryingCapacity;
  return Math.min(stock, effort * law.maxDailyEffortYield * proportional);
}

/** A legal harvest is physically possible even over a licence quota; the caller records the fact. */
export function harvestNaturalStock(input: {
  readonly law: RegeneratingStockLaw;
  readonly stock: number;
  readonly effort: number;
}): { readonly harvested: number; readonly remaining: number } {
  const harvested = effortYield(input.law, input.stock, input.effort);
  return { harvested, remaining: Math.max(0, input.stock - harvested) };
}

/**
 * Segmented settlement: each segment is a whole number of days with an optional daily harvest.
 * Calling this with one segment and calling it per segment must agree exactly, which the tests pin.
 */
export function settleRegeneratingStockSegments(input: {
  readonly law: RegeneratingStockLaw;
  readonly openingStock: number;
  readonly segments: readonly {
    readonly days: number;
    readonly harvestByDay?: readonly number[];
  }[];
}): { readonly stock: number; readonly harvested: number } {
  let stock = input.openingStock;
  let harvested = 0;
  for (const segment of input.segments) {
    const settled = settleRegeneratingStock({
      law: input.law,
      openingStock: stock,
      days: segment.days,
      ...(segment.harvestByDay === undefined ? {} : { harvestByDay: segment.harvestByDay }),
    });
    stock = settled.stock;
    harvested += settled.harvested;
  }
  return { stock, harvested };
}
