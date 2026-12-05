export type AmmPool = {
  readonly commodity: string;
  readonly commodityReserve: number;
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
  return { ...input };
}

export function getSpotPrice(pool: AmmPool): number {
  return pool.currencyReserve / pool.commodityReserve;
}

export function getInvariant(pool: AmmPool): number {
  return pool.commodityReserve * pool.currencyReserve;
}

export function buyFromPool(pool: AmmPool, commodityAmount: number): AmmTradeResult {
  assertPositiveFinite(commodityAmount, 'commodityAmount');
  if (commodityAmount >= pool.commodityReserve) {
    throw new Error('cannot buy entire pool reserve');
  }

  const spotPriceBefore = getSpotPrice(pool);
  const invariantBefore = getInvariant(pool);
  const commodityReserveAfter = pool.commodityReserve - commodityAmount;
  const currencyReserveAfter = invariantBefore / commodityReserveAfter;
  const currencyPaid = currencyReserveAfter - pool.currencyReserve;
  const poolAfter = createAmmPool({
    commodity: pool.commodity,
    commodityReserve: commodityReserveAfter,
    currencyReserve: currencyReserveAfter,
    ...(pool.regionId === undefined ? {} : { regionId: pool.regionId }),
  });
  const effectivePrice = currencyPaid / commodityAmount;
  const spotPriceAfter = getSpotPrice(poolAfter);

  return {
    poolBefore: pool,
    poolAfter,
    commodityDelta: -commodityAmount,
    currencyDelta: currencyPaid,
    effectivePrice,
    spotPriceBefore,
    spotPriceAfter,
    slippageRatio: effectivePrice / spotPriceBefore - 1,
    invariantBefore,
    invariantAfter: getInvariant(poolAfter),
    moneySupplyDelta: -currencyPaid,
  };
}

export function sellToPool(pool: AmmPool, commodityAmount: number): AmmTradeResult {
  assertPositiveFinite(commodityAmount, 'commodityAmount');

  const spotPriceBefore = getSpotPrice(pool);
  const invariantBefore = getInvariant(pool);
  const commodityReserveAfter = pool.commodityReserve + commodityAmount;
  const currencyReserveAfter = invariantBefore / commodityReserveAfter;
  const currencyPaidOut = pool.currencyReserve - currencyReserveAfter;
  const poolAfter = createAmmPool({
    commodity: pool.commodity,
    commodityReserve: commodityReserveAfter,
    currencyReserve: currencyReserveAfter,
    ...(pool.regionId === undefined ? {} : { regionId: pool.regionId }),
  });
  const effectivePrice = currencyPaidOut / commodityAmount;
  const spotPriceAfter = getSpotPrice(poolAfter);

  return {
    poolBefore: pool,
    poolAfter,
    commodityDelta: commodityAmount,
    currencyDelta: -currencyPaidOut,
    effectivePrice,
    spotPriceBefore,
    spotPriceAfter,
    slippageRatio: effectivePrice / spotPriceBefore - 1,
    invariantBefore,
    invariantAfter: getInvariant(poolAfter),
    moneySupplyDelta: currencyPaidOut,
  };
}

/**
 * amm-execution-v1: guarded execution on top of the constant-product math above.
 *
 * - Slippage limits: a buy may carry `maxCurrencyIn`, a sell `minCurrencyOut`, a budget buy
 *   `minCommodityOut`. A trade beyond its limit is refused (not thrown) with the fresh quote, so the
 *   caller can show the trader what the pool would have done.
 * - Rounding against the trader (`rounding: 'pool-favoring'`, the default here): after the exact
 *   formula the recorded reserves are nudged by whole ulps in the pool's favor: the side the trader
 *   fixes (goods in or out, or the currency budget) never records more than the pool actually holds,
 *   and the other side is raised until `invariantAfter ≥ invariantBefore`. Floating-point error can
 *   therefore never let a trader take value out of the pool, including over a buy-then-sell round
 *   trip. `'exact'` reproduces `buyFromPool`/`sellToPool` bit for bit.
 *
 * `buyFromPool` and `sellToPool` keep their v0 behavior unchanged.
 */
export const AMM_EXECUTION_VERSION = 'amm-execution-v1';

export type AmmRounding = 'exact' | 'pool-favoring';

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
  options: { readonly maxCurrencyIn?: number; readonly rounding?: AmmRounding } = {},
): AmmExecutionResult {
  const rounding = options.rounding ?? 'pool-favoring';
  let trade = buyFromPool(pool, commodityAmount);
  if (rounding === 'pool-favoring') {
    // The pool must not record more goods than it still holds.
    const commodityReserveAfter = lowerWhile(
      trade.poolAfter.commodityReserve,
      (reserve) => pool.commodityReserve - reserve < commodityAmount,
    );
    const currencyReserveAfter = raiseUntilInvariant(
      trade.poolAfter.currencyReserve,
      commodityReserveAfter,
      pool,
    );
    if (
      !(currencyReserveAfter > pool.currencyReserve) ||
      !(commodityReserveAfter < pool.commodityReserve)
    ) {
      throw new Error('buy is too small to cost anything after rounding');
    }
    trade = tradeResult(pool, commodityReserveAfter, currencyReserveAfter);
  }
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
  options: { readonly minCurrencyOut?: number; readonly rounding?: AmmRounding } = {},
): AmmExecutionResult {
  const rounding = options.rounding ?? 'pool-favoring';
  let trade = sellToPool(pool, commodityAmount);
  if (rounding === 'pool-favoring') {
    // The pool must not record more goods than it received.
    const commodityReserveAfter = lowerWhile(
      trade.poolAfter.commodityReserve,
      (reserve) => reserve - pool.commodityReserve > commodityAmount,
    );
    const currencyReserveAfter = raiseUntilInvariant(
      trade.poolAfter.currencyReserve,
      commodityReserveAfter,
      pool,
    );
    // Strict: a sell the rounding leaves paying nothing (or taking in nothing) is no trade.
    if (
      !(currencyReserveAfter < pool.currencyReserve) ||
      !(commodityReserveAfter > pool.commodityReserve)
    ) {
      throw new Error('sell is too small to pay out after rounding');
    }
    trade = tradeResult(pool, commodityReserveAfter, currencyReserveAfter);
  }
  if (options.minCurrencyOut !== undefined) {
    assertNonNegativeFinite(options.minCurrencyOut, 'minCurrencyOut');
    if (-trade.currencyDelta < options.minCurrencyOut) {
      return refused('min-currency-out-not-met', options.minCurrencyOut, trade, 'pay', 'below');
    }
  }
  return { status: 'filled', trade };
}

/**
 * Spend exactly `currencyBudget` on the pool's commodity: the pool takes the whole budget and pays
 * out `commodityReserve − k / (currencyReserve + budget)` units (rounded against the trader by
 * default). Refused when that is fewer than `minCommodityOut`.
 */
export function buyWithCurrency(
  pool: AmmPool,
  currencyBudget: number,
  options: { readonly minCommodityOut?: number; readonly rounding?: AmmRounding } = {},
): AmmExecutionResult {
  assertPositiveFinite(currencyBudget, 'currencyBudget');
  const rounding = options.rounding ?? 'pool-favoring';
  const invariantBefore = getInvariant(pool);
  const currencyReserveAfter =
    rounding === 'pool-favoring'
      ? // The pool must not record more currency than it received.
        lowerWhile(
          pool.currencyReserve + currencyBudget,
          (reserve) => reserve - pool.currencyReserve > currencyBudget,
        )
      : pool.currencyReserve + currencyBudget;
  let commodityReserveAfter = invariantBefore / currencyReserveAfter;
  if (rounding === 'pool-favoring') {
    commodityReserveAfter = raiseUntilInvariant(commodityReserveAfter, currencyReserveAfter, pool);
  }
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
  return {
    status: 'refused',
    reason,
    message: `the pool would ${verb} ${actual}, ${side} the limit ${limit} (spot now ${quote.spotPriceBefore})`,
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
