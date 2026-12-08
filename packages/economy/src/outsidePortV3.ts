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
