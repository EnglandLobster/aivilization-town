/**
 * `waste-stock-v1` contract (W2a.1): waste is a bad-thing stock, not a deleted quantity.
 *
 * A household or process produces waste; collection and processing are service processes. Waste
 * that nobody collects stays where it is and becomes a place-level field source (RFC §4 D12). The
 * stock is counted in the same conservation identity as goods: produced plus imported equals
 * consumed plus exported plus processed plus what remains.
 *
 * Shape only. The collection route, the field settlement and the conservation checks arrive with
 * Track U.
 */
export const WASTE_STOCK_KIND = 'bad-thing' as const;

export const WASTE_STOCK_VERSION = 'waste-stock-v1' as const;
export type WasteStockVersion = typeof WASTE_STOCK_VERSION;

/** One place's stock of one waste commodity. */
export type WasteStock = {
  readonly version: WasteStockVersion;
  readonly locationId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly kind: typeof WASTE_STOCK_KIND;
  readonly processId?: string;
  readonly since: number;
};

/** The definition's waste stocks (founding stock may be empty). */
export type WasteStockTerms = {
  readonly version: WasteStockVersion;
  readonly stocks: readonly WasteStock[];
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isQuantity = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-waste-stock:<detail>`. */
export function assertWasteStock(stock: WasteStock): void {
  if (!isRecord(stock)) throw new Error('invalid-waste-stock:shape');
  if (stock.version !== WASTE_STOCK_VERSION)
    throw new Error(`invalid-waste-stock:version:${String(stock.version)}`);
  if (!isName(stock.locationId) || !isName(stock.commodity))
    throw new Error('invalid-waste-stock:id');
  if (stock.kind !== WASTE_STOCK_KIND) throw new Error('invalid-waste-stock:kind');
  if (!isQuantity(stock.quantity)) throw new Error('invalid-waste-stock:quantity');
  if (stock.processId !== undefined && !isName(stock.processId))
    throw new Error('invalid-waste-stock:process');
  if (!Number.isSafeInteger(stock.since) || stock.since < 0)
    throw new Error('invalid-waste-stock:since');
}

/** Throws `invalid-waste-stock-terms:<detail>`. */
export function assertWasteStockTerms(terms: WasteStockTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-waste-stock-terms:shape');
  if (terms.version !== WASTE_STOCK_VERSION)
    throw new Error(`invalid-waste-stock-terms:version:${String(terms.version)}`);
  if (!isArrayOf(terms.stocks)) throw new Error('invalid-waste-stock-terms:stocks');
  const seen = new Set<string>();
  for (const stock of terms.stocks) {
    assertWasteStock(stock);
    const key = `${stock.locationId}\u0000${stock.commodity}`;
    if (seen.has(key)) throw new Error(`invalid-waste-stock-terms:duplicate:${key}`);
    seen.add(key);
  }
}

/** Every waste commodity name the terms introduce. */
export function wasteStockNamedGoods(terms: WasteStockTerms): string[] {
  return terms.stocks.map((stock) => stock.commodity);
}
