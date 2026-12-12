import { assertCents, formatYuan } from '@aivilization/sim-core';

export type AmmPool = {
  readonly commodity: string;
  readonly commodityReserve: number;
  /** Whole cents (`money-cents-v1`). */
  readonly currencyReserve: number;
  /**
   * Optional regional market this pool belongs to. When the regional-markets
   * switch is enabled, each region keeps an independent AMM pool per commodity
   * so prices can diverge across the town; when disabled (the default) this is
   * undefined and the pool is the single global market pool. The AMM math is
   * agnostic to this field — it is an addressing concern, not a pricing one.
   */
  readonly regionId?: string;
};

export type AmmTradeResult = {
  readonly poolBefore: AmmPool;
  readonly poolAfter: AmmPool;
  readonly commodityDelta: number;
  readonly currencyDelta: number;
  readonly effectivePrice: number;
  readonly spotPriceBefore: number;
  readonly spotPriceAfter: number;
  readonly slippageRatio: number;
  readonly invariantBefore: number;
  readonly invariantAfter: number;
  readonly moneySupplyDelta: number;
};

export function createAmmPool(input: AmmPool): AmmPool {
  if (input.commodity.length === 0) {
    throw new Error('commodity must not be empty');
  }
  assertPositiveFinite(input.commodityReserve, 'commodityReserve');
  assertPositiveFinite(input.currencyReserve, 'currencyReserve');
  assertCents(input.currencyReserve, 'currencyReserve');
  return { ...input };
}

export function getSpotPrice(pool: AmmPool): number {
  return pool.currencyReserve / pool.commodityReserve;
}

export function getInvariant(pool: AmmPool): number {
  return pool.commodityReserve * pool.currencyReserve;
}

/**
 * money-cents-v1: the currency reserve is whole cents, so every trade moves a whole number of cents,
 * rounded against the trader: a buy costs the smallest whole-cent amount, and a sell pays the
 * largest, that keep `commodityReserve × currencyReserve` at or above its value before the trade
 * (compared exactly, not after rounding the products). The pool's invariant therefore never
 * decreases, including over a buy-then-sell round trip. A sell too small to be worth a cent is no
 * trade.
 */
export function buyFromPool(pool: AmmPool, commodityAmount: number): AmmTradeResult {
  assertPositiveFinite(commodityAmount, 'commodityAmount');
  if (commodityAmount >= pool.commodityReserve) {
    throw new Error('cannot buy entire pool reserve');
  }
  return buyAt(pool, pool.commodityReserve - commodityAmount);
}

export function sellToPool(pool: AmmPool, commodityAmount: number): AmmTradeResult {
  assertPositiveFinite(commodityAmount, 'commodityAmount');
  return sellAt(pool, pool.commodityReserve + commodityAmount);
}

function buyAt(pool: AmmPool, commodityReserveAfter: number): AmmTradeResult {
  const currencyReserveAfter = Math.max(
    pool.currencyReserve + 1,
    leastCurrencyReserve(commodityReserveAfter, pool),
  );
  return tradeResult(pool, commodityReserveAfter, currencyReserveAfter);
}

function sellAt(pool: AmmPool, commodityReserveAfter: number): AmmTradeResult {
  const currencyReserveAfter = leastCurrencyReserve(commodityReserveAfter, pool);
  if (!(currencyReserveAfter < pool.currencyReserve)) {
    throw new Error('sell is too small to pay out a cent');
  }
  return tradeResult(pool, commodityReserveAfter, currencyReserveAfter);
}

/** The least whole-cent currency reserve that keeps the invariant beside `commodityReserve`. */
function leastCurrencyReserve(commodityReserve: number, before: AmmPool): number {
  let reserve = Math.ceil(getInvariant(before) / commodityReserve);
  for (let step = 0; ; step++) {
    if (step > 64) throw new Error('amm rounding did not converge');
    const fits = exactProductAtLeast(
      reserve,
      commodityReserve,
      before.commodityReserve,
      before.currencyReserve,
    );
    if (!fits) reserve += 1;
    else if (
      reserve > 1 &&
      exactProductAtLeast(
        reserve - 1,
        commodityReserve,
        before.commodityReserve,
        before.currencyReserve,
      )
    )
      reserve -= 1;
    else return reserve;
  }
}

/**
 * amm-execution-v1: guarded execution on top of the constant-product math above.
 *
 * - Slippage limits: a buy may carry `maxCurrencyIn`, a sell `minCurrencyOut`, a budget buy
 *   `minCommodityOut`. A trade beyond its limit is refused (not thrown) with the fresh quote, so the
 *   caller can show the trader what the pool would have done.
 * - The goods side is nudged by whole ulps in the pool's favor too: the side the trader fixes
 *   (goods in or out) never records more than the pool actually holds.
 */
export const AMM_EXECUTION_VERSION = 'amm-execution-v1';

export type AmmExecutionRefusalReason =
  | 'max-currency-in-exceeded'
  | 'min-currency-out-not-met'
  | 'min-commodity-out-not-met';

export type AmmExecutionResult =
  | { readonly status: 'filled'; readonly trade: AmmTradeResult }
  | {
      readonly status: 'refused';
      readonly reason: AmmExecutionRefusalReason;
      readonly message: string;
      /** The limit the trader set. */
      readonly limit: number;
      /** What the pool would have done: the latest quote for the same request. */
      readonly quote: AmmTradeResult;
    };

/** Buy `commodityAmount` units; refused when it would cost more than `maxCurrencyIn`. */
export function executeAmmBuy(
  pool: AmmPool,
  commodityAmount: number,
  options: { readonly maxCurrencyIn?: number } = {},
): AmmExecutionResult {
  assertPositiveFinite(commodityAmount, 'commodityAmount');
  if (commodityAmount >= pool.commodityReserve) {
    throw new Error('cannot buy entire pool reserve');
  }
  // The pool must not record more goods than it still holds.
  const commodityReserveAfter = lowerWhile(
    pool.commodityReserve - commodityAmount,
    (reserve) => pool.commodityReserve - reserve < commodityAmount,
  );
  if (!(commodityReserveAfter < pool.commodityReserve)) {
    throw new Error('buy is too small to cost anything after rounding');
  }
  const trade = buyAt(pool, commodityReserveAfter);
  if (options.maxCurrencyIn !== undefined) {
    assertNonNegativeFinite(options.maxCurrencyIn, 'maxCurrencyIn');
    if (trade.currencyDelta > options.maxCurrencyIn) {
      return refused('max-currency-in-exceeded', options.maxCurrencyIn, trade, 'cost', 'above');
    }
  }
  return { status: 'filled', trade };
}

/** Sell `commodityAmount` units; refused when it would pay less than `minCurrencyOut`. */
export function executeAmmSell(
  pool: AmmPool,
  commodityAmount: number,
  options: { readonly minCurrencyOut?: number } = {},
): AmmExecutionResult {
  assertPositiveFinite(commodityAmount, 'commodityAmount');
  // The pool must not record more goods than it received.
  const commodityReserveAfter = lowerWhile(
    pool.commodityReserve + commodityAmount,
    (reserve) => reserve - pool.commodityReserve > commodityAmount,
  );
  if (!(commodityReserveAfter > pool.commodityReserve)) {
    throw new Error('sell is too small to pay out a cent');
  }
  const trade = sellAt(pool, commodityReserveAfter);
  if (options.minCurrencyOut !== undefined) {
    assertNonNegativeFinite(options.minCurrencyOut, 'minCurrencyOut');
    if (-trade.currencyDelta < options.minCurrencyOut) {
      return refused('min-currency-out-not-met', options.minCurrencyOut, trade, 'pay', 'below');
    }
  }
  return { status: 'filled', trade };
}

/**
 * Spend exactly `currencyBudget` cents on the pool's commodity: the pool takes the whole budget and
 * pays out `commodityReserve − k / (currencyReserve + budget)` units, rounded against the trader.
 * Refused when that is fewer than `minCommodityOut`.
 */
export function buyWithCurrency(
  pool: AmmPool,
  currencyBudget: number,
  options: { readonly minCommodityOut?: number } = {},
): AmmExecutionResult {
  assertPositiveFinite(currencyBudget, 'currencyBudget');
  assertCents(currencyBudget, 'currencyBudget');
  const currencyReserveAfter = pool.currencyReserve + currencyBudget;
  const commodityReserveAfter = raiseUntilInvariant(
    getInvariant(pool) / currencyReserveAfter,
    currencyReserveAfter,
    pool,
  );
  if (!(commodityReserveAfter < pool.commodityReserve)) {
    throw new Error('currencyBudget is too small to buy any commodity');
  }
  const trade = tradeResult(pool, commodityReserveAfter, currencyReserveAfter);
  if (options.minCommodityOut !== undefined) {
    assertNonNegativeFinite(options.minCommodityOut, 'minCommodityOut');
    if (-trade.commodityDelta < options.minCommodityOut) {
      return refused(
        'min-commodity-out-not-met',
        options.minCommodityOut,
        trade,
        'deliver',
        'below',
      );
    }
  }
  return { status: 'filled', trade };
}

function refused(
  reason: AmmExecutionRefusalReason,
  limit: number,
  quote: AmmTradeResult,
  verb: string,
  side: 'above' | 'below',
): AmmExecutionResult {
  const actual =
    reason === 'max-currency-in-exceeded'
      ? quote.currencyDelta
      : reason === 'min-currency-out-not-met'
        ? -quote.currencyDelta
        : -quote.commodityDelta;
  // Money reads in yuan here: the message is what a trader is shown.
  const shown = (value: number) => (verb === 'deliver' ? String(value) : formatYuan(value));
  return {
    status: 'refused',
    reason,
    message: `the pool would ${verb} ${shown(actual)}, ${side} the limit ${shown(limit)} (spot now ${formatYuan(quote.spotPriceBefore)})`,
    limit,
    quote,
  };
}

/** A trade result from the pool before and the recorded reserves after (the deltas follow). */
function tradeResult(
  pool: AmmPool,
  commodityReserveAfter: number,
  currencyReserveAfter: number,
): AmmTradeResult {
  const poolAfter = createAmmPool({
    commodity: pool.commodity,
    commodityReserve: commodityReserveAfter,
    currencyReserve: currencyReserveAfter,
    ...(pool.regionId === undefined ? {} : { regionId: pool.regionId }),
  });
  const commodityDelta = commodityReserveAfter - pool.commodityReserve;
  const currencyDelta = currencyReserveAfter - pool.currencyReserve;
  const spotPriceBefore = getSpotPrice(pool);
  const effectivePrice = Math.abs(currencyDelta / commodityDelta);
  return {
    poolBefore: pool,
    poolAfter,
    commodityDelta,
    currencyDelta,
    effectivePrice,
    spotPriceBefore,
    spotPriceAfter: getSpotPrice(poolAfter),
    slippageRatio: effectivePrice / spotPriceBefore - 1,
    invariantBefore: getInvariant(pool),
    invariantAfter: getInvariant(poolAfter),
    moneySupplyDelta: -currencyDelta,
  };
}

/**
 * Smallest `value' ≥ value` (in whole ulps) with `value' × other ≥ commodityReserve ×
 * currencyReserve` of the pool before, compared exactly (not after rounding the products).
 */
function raiseUntilInvariant(value: number, other: number, before: AmmPool): number {
  let raised = value;
  for (
    let step = 0;
    !exactProductAtLeast(raised, other, before.commodityReserve, before.currencyReserve);
    step++
  ) {
    if (step > 64) throw new Error('amm rounding did not converge');
    raised = nextUp(raised);
  }
  return raised;
}

/** Whether `a × b ≥ c × d` in exact arithmetic (positive finite operands, no overflow). */
function exactProductAtLeast(a: number, b: number, c: number, d: number): boolean {
  const [p1, e1] = twoProduct(a, b);
  const [p2, e2] = twoProduct(c, d);
  // Distinct rounded products order the exact ones; equal ones are ordered by their exact errors.
  return p1 !== p2 ? p1 > p2 : e1 >= e2;
}

/** Dekker's error-free product: `a × b = p + e` exactly. */
function twoProduct(a: number, b: number): readonly [number, number] {
  const p = a * b;
  const [ah, al] = split(a);
  const [bh, bl] = split(b);
  return [p, ah * bh - p + ah * bl + al * bh + al * bl];
}

function split(a: number): readonly [number, number] {
  const c = 134_217_729 * a; // 2^27 + 1
  const hi = c - (c - a);
  return [hi, a - hi];
}

/** Steps a positive reserve down by whole ulps while `tooHigh` holds. */
function lowerWhile(value: number, tooHigh: (value: number) => boolean): number {
  let lowered = value;
  for (let step = 0; tooHigh(lowered); step++) {
    if (step > 64) throw new Error('amm rounding did not converge');
    lowered = nextDown(lowered);
  }
  return lowered;
}

const ulpView = new DataView(new ArrayBuffer(8));
/** The next representable double above a positive finite `value`. */
function nextUp(value: number): number {
  ulpView.setFloat64(0, value);
  ulpView.setBigUint64(0, ulpView.getBigUint64(0) + 1n);
  return ulpView.getFloat64(0);
}

/** The next representable double below a positive finite `value`. */
function nextDown(value: number): number {
  ulpView.setFloat64(0, value);
  ulpView.setBigUint64(0, ulpView.getBigUint64(0) - 1n);
  return ulpView.getFloat64(0);
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative finite number`);
  }
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive`);
  }
}
