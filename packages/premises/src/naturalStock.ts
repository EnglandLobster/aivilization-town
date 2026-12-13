/**
 * `regenerating-stock-v1` (premises side): natural stock bound to a parcel (RFC W2b §4 D13).
 *
 * The law lives in `economy`; this clause binds a parcel, a commodity and a law id, and records
 * the opening stock. A stock changes only through the law's daily settlement and a committed
 * harvest, never by an edit of this clause.
 */

import { REGENERATING_STOCK_VERSION } from '@aivilization/economy';

export type NaturalStockBinding = {
  readonly version: typeof REGENERATING_STOCK_VERSION;
  readonly parcelId: string;
  readonly commodity: string;
  readonly lawId: string;
  readonly openingStock: number;
  /** Optional map location where residents stand to survey and harvest this commons parcel. */
  readonly locationId?: string;
};

export type NaturalStockTerms = {
  readonly version: typeof REGENERATING_STOCK_VERSION;
  readonly bindings: readonly NaturalStockBinding[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-natural-stock-terms:<detail>`. */
export function assertNaturalStockTerms(terms: NaturalStockTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-natural-stock-terms:shape');
  if (terms.version !== REGENERATING_STOCK_VERSION)
    throw new Error('invalid-natural-stock-terms:version');
  if (!isArrayOf(terms.bindings) || terms.bindings.length === 0)
    throw new Error('invalid-natural-stock-terms:bindings');
  const seen = new Set<string>();
  for (const [index, binding] of terms.bindings.entries()) {
    if (binding.version !== REGENERATING_STOCK_VERSION)
      throw new Error(`invalid-natural-stock-terms:binding-version:${index}`);
    if (!isName(binding.parcelId)) throw new Error(`invalid-natural-stock-terms:parcel:${index}`);
    if (!isName(binding.commodity))
      throw new Error(`invalid-natural-stock-terms:commodity:${index}`);
    if (!isName(binding.lawId)) throw new Error(`invalid-natural-stock-terms:law:${index}`);
    const key = `${binding.parcelId}/${binding.commodity}`;
    if (seen.has(key)) throw new Error(`invalid-natural-stock-terms:duplicate:${key}`);
    seen.add(key);
    if (
      typeof binding.openingStock !== 'number' ||
      !Number.isFinite(binding.openingStock) ||
      binding.openingStock < 0
    )
      throw new Error(`invalid-natural-stock-terms:stock:${index}`);
    if (binding.locationId !== undefined && !isName(binding.locationId))
      throw new Error(`invalid-natural-stock-terms:location:${index}`);
  }
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
