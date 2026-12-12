import { createSeededRandom } from '@aivilization/sim-core';
import { createAmmPool, getSpotPrice, type AmmPool } from './amm';
import { roundCents } from '@aivilization/sim-core';

/**
 * outside-market-trader-v1: the outside world is a real but costly counterparty that moves on its
 * own. Code sets costs and facts only; whom to trade with, and at what price, stays with residents.
 *
 * - Spread: the outside buys at spot × (1 − halfSpread) and sells at spot × (1 + halfSpread). The
 *   pool moves as the plain constant-product market would; the difference is paid to the external
 *   sector, so money conserves.
 * - At each daily boundary every outside pool closes `dailyReversion` of the gap between its
 *   reserves and its reference reserves (outside supply and demand), and with a seeded chance one
 *   commodity's reference price shifts for a few days (an external shock), then returns.
 * - Reference prices of processed goods reflect their inputs (`deriveValueAddedReferencePrices`).
 */
export const OUTSIDE_MARKET_TRADER_VERSION = 'outside-market-trader-v1';
/**
 * outside-market-trader-v2: the same trader with shocks that cannot be traded risk-free.
 *
 * In v1 a down shock multiplies a pool's currency by `1 − magnitude` (as low as 0.5) and its end
 * divides by it again: a known, dated jump of up to 2× while a buy-then-sell round trip through the
 * outside costs `(1 + halfSpread) / (1 − halfSpread)` (1.67× at 25%), so buying just before the end
 * and selling just after is a certain profit. v2:
 *
 * - shifts the reference by the log-symmetric factor `exp(±magnitude)` (up and down by the same
 *   log amount),
 * - does not jump at the end: the pool's reference returns to normal and the pool walks back with
 *   the ordinary `dailyReversion`, so a day moves the price by at most
 *   `(1 − dailyReversion) + dailyReversion × exp(magnitude)`,
 * - refuses a policy whose largest shock step `exp(maxMagnitude)` is not below the round-trip
 *   friction `(1 + halfSpread) / (1 − halfSpread)`, so even the unannounced onset step cannot be
 *   bought before and sold after at a profit.
 *
 * The policy has the same fields as v1; only `version` selects the rules.
 */
export const OUTSIDE_MARKET_TRADER_V2_VERSION = 'outside-market-trader-v2';
export type OutsideTraderVersion =
  | typeof OUTSIDE_MARKET_TRADER_VERSION
  | typeof OUTSIDE_MARKET_TRADER_V2_VERSION;
export type OutsideTraderPolicy = {
  readonly version: OutsideTraderVersion;
  /** The outside buys at spot × (1 − halfSpread) and sells at spot × (1 + halfSpread). */
  readonly halfSpread: number;
  /** Length of one outside day (the boundary at which pools revert and shocks start or end). */
  readonly intervalMs: number;
  /** Fraction of the gap to the reference reserves the outside closes at each boundary. */
  readonly dailyReversion: number;
  /** A recipe output's reference price is at least its inputs' references × (1 + premium). */
  readonly valueAddedPremium: number;
  readonly shock: {
    /** Chance, drawn from the town seed and the day, that a shock starts while none is active. */
    readonly dailyProbability: number;
    /**
     * The reference price moves by a factor of 1 ± magnitude (v1) or exp(±magnitude) (v2),
     * magnitude in [min, max].
     */
    readonly minMagnitude: number;
    readonly maxMagnitude: number;
    /** Whole outside days the shock lasts, in [minDays, maxDays]. */
    readonly minDays: number;
    readonly maxDays: number;
  };
  /** Completed resident orders kept in the public price record, per commodity. */
  readonly priceRecordLimit: number;
};
// The values (spread, reversion, premium, shocks) are the town's calibration: its definition's
// `economy.outsideTrader`, recorded into the world when the trader is enabled.

export function assertOutsideTraderPolicy(p: OutsideTraderPolicy): void {
  const fraction = (v: number, max: number) => Number.isFinite(v) && v >= 0 && v < max;
  const s = p.shock;
  if (
    (p.version !== OUTSIDE_MARKET_TRADER_VERSION &&
      p.version !== OUTSIDE_MARKET_TRADER_V2_VERSION) ||
    !fraction(p.halfSpread, 1) ||
    !Number.isSafeInteger(p.intervalMs) ||
    p.intervalMs < 1 ||
    !fraction(p.dailyReversion, 1.000_000_1) ||
    !fraction(p.valueAddedPremium, 10) ||
    !fraction(s.dailyProbability, 1.000_000_1) ||
    !fraction(s.minMagnitude, 1) ||
    !fraction(s.maxMagnitude, 1) ||
    s.minMagnitude > s.maxMagnitude ||
    !Number.isSafeInteger(s.minDays) ||
    !Number.isSafeInteger(s.maxDays) ||
    s.minDays < 1 ||
    s.minDays > s.maxDays ||
    !Number.isSafeInteger(p.priceRecordLimit) ||
    p.priceRecordLimit < 1 ||
    p.priceRecordLimit > 1000 ||
    (p.version === OUTSIDE_MARKET_TRADER_V2_VERSION &&
      !(Math.exp(s.maxMagnitude) < outsideRoundTripFriction(p)))
  )
    throw new Error('invalid-outside-trader-policy');
}

/** What a buy-then-sell round trip through the outside costs at one price: ask / bid. */
export function outsideRoundTripFriction(policy: OutsideTraderPolicy): number {
  return (1 + policy.halfSpread) / (1 - policy.halfSpread);
}

/** The shock's multiplicative factor under the policy's version. */
export function outsideShockFactor(
  policy: OutsideTraderPolicy,
  direction: 'up' | 'down',
  magnitude: number,
): number {
  if (policy.version === OUTSIDE_MARKET_TRADER_V2_VERSION) {
    return Math.exp(direction === 'up' ? magnitude : -magnitude);
  }
  return direction === 'up' ? 1 + magnitude : 1 - magnitude;
}

/**
 * The price the outside currently anchors a pool to: its reference reserves' price, shifted by the
 * active shock when it is on this commodity. An exogenous price a resident cannot move by trading
 * (the external-trade-v2 `'outside-reference'` anchor).
 */
export function outsideReferencePrice(
  reference: OutsideReference,
  shock: OutsideShock | undefined,
): number {
  const price = reference.currencyReserve / reference.commodityReserve;
  if (!Number.isFinite(price) || price <= 0) throw new Error('invalid-outside-reference');
  return shock?.commodity === reference.commodity ? price * shock.factor : price;
}

/** What the outside keeps on a trade whose plain market value is `poolAmount`. */
export function outsideSpreadAmount(poolAmount: number, policy: OutsideTraderPolicy): number {
  if (!Number.isFinite(poolAmount) || poolAmount < 0) throw new Error('invalid-pool-amount');
  return roundCents(poolAmount * policy.halfSpread);
}

/** The outside's quote for one unit at the pool's spot price (before slippage). */
export function outsideQuote(pool: AmmPool, policy: OutsideTraderPolicy) {
  const spot = getSpotPrice(pool);
  return { spot, bid: spot * (1 - policy.halfSpread), ask: spot * (1 + policy.halfSpread) };
}

export type ValueAddedRecipe = {
  readonly inputs: Readonly<Record<string, number>>;
  readonly outputs: Readonly<Record<string, number>>;
};
/**
 * Reference prices where every recipe output is worth at least what its inputs are worth plus the
 * premium: per output unit, Σ input reference × quantity × (1 + premium) / output units. Goods no
 * recipe makes keep their base price. Repeated over the recipe graph until nothing rises; a cycle
 * that keeps raising prices is refused. Deterministic: depends only on the arguments.
 */
export function deriveValueAddedReferencePrices(input: {
  readonly basePrices: Readonly<Record<string, number>>;
  readonly recipes: readonly ValueAddedRecipe[];
  readonly premium: number;
}): Record<string, number> {
  if (!Number.isFinite(input.premium) || input.premium < 0) throw new Error('invalid-premium');
  const prices: Record<string, number> = {};
  for (const [good, price] of Object.entries(input.basePrices)) {
    if (!Number.isFinite(price) || price <= 0) throw new Error('invalid-base-price');
    prices[good] = price;
  }
  for (let pass = 0; pass <= input.recipes.length; pass++) {
    let changed = false;
    for (const recipe of input.recipes) {
      const inputs = Object.entries(recipe.inputs);
      if (!inputs.length || inputs.some(([good]) => prices[good] === undefined)) continue;
      const cost = inputs.reduce((sum, [good, quantity]) => sum + prices[good]! * quantity, 0);
      const units = Object.values(recipe.outputs).reduce((sum, quantity) => sum + quantity, 0);
      if (!(units > 0)) continue;
      const floor = (cost * (1 + input.premium)) / units;
      for (const good of Object.keys(recipe.outputs))
        if (prices[good] === undefined || prices[good] < floor) {
          prices[good] = floor;
          changed = true;
        }
    }
    if (!changed) return prices;
  }
  throw new Error('value-added-recipe-cycle');
}

/** One commodity's outside reference price, shifted by `factor` over [since, until). */
export type OutsideShock = {
  readonly commodity: string;
  readonly direction: 'up' | 'down';
  readonly magnitude: number;
  readonly factor: number;
  readonly since: number;
  readonly until: number;
};
/** The reserves an outside pool reverts toward (fixed at founding). */
export type OutsideReference = {
  readonly commodity: string;
  readonly commodityReserve: number;
  readonly currencyReserve: number;
};

/** Seeded draw for the boundary of outside day `day`: undefined when no shock starts. */
export function drawOutsideShock(input: {
  readonly seed: string;
  readonly day: number;
  readonly at: number;
  readonly commodities: readonly string[];
  readonly policy: OutsideTraderPolicy;
}): OutsideShock | undefined {
  const s = input.policy.shock;
  if (!input.commodities.length) return undefined;
  const rng = createSeededRandom(`${input.seed}:outside-shock:${input.day}`);
  if (!(rng.nextFloat() < s.dailyProbability)) return undefined;
  const commodity =
    input.commodities[Math.floor(rng.nextFloat() * input.commodities.length)] ??
    input.commodities[0]!;
  const up = rng.nextFloat() < 0.5;
  const magnitude = s.minMagnitude + rng.nextFloat() * (s.maxMagnitude - s.minMagnitude);
  const days = s.minDays + Math.floor(rng.nextFloat() * (s.maxDays - s.minDays + 1));
  return {
    commodity,
    direction: up ? 'up' : 'down',
    magnitude,
    factor: outsideShockFactor(input.policy, up ? 'up' : 'down', magnitude),
    since: input.at,
    until: input.at + days * input.policy.intervalMs,
  };
}

export type OutsidePoolMove = {
  readonly poolKey: string;
  readonly commodity: string;
  readonly poolAfter: AmmPool;
  /** Goods the outside supplied (+) or took (−); currency it put in (+) or took out (−). */
  readonly commodityDelta: number;
  readonly currencyDelta: number;
};
export type OutsideMarketDay = {
  readonly day: number;
  readonly shockEnded?: OutsideShock;
  readonly shockStarted?: OutsideShock;
  readonly moves: readonly OutsidePoolMove[];
};

/**
 * What the outside does at the boundary `at` (= foundedAt + day × intervalMs): a shock whose time
 * is up ends (v1: its pools' currency reserves are divided by its factor; v2: no step, the pools
 * walk back by reversion), a new one may start when
 * none is active (multiplied by its factor), then every pool with a reference closes
 * `dailyReversion` of the gap to its reference reserves, the active shock's commodity toward the
 * shifted reference. Pools are visited in key order. O(pools).
 */
export function decideOutsideMarketDay(input: {
  readonly policy: OutsideTraderPolicy;
  readonly seed: string;
  readonly foundedAt: number;
  readonly at: number;
  readonly pools: Readonly<Record<string, AmmPool>>;
  readonly references: Readonly<Record<string, OutsideReference>>;
  readonly shock: OutsideShock | undefined;
}): OutsideMarketDay {
  const p = input.policy;
  const elapsed = input.at - input.foundedAt;
  if (elapsed <= 0 || elapsed % p.intervalMs !== 0) throw new Error('outside-day-not-at-boundary');
  const day = elapsed / p.intervalMs;
  const ended = input.shock && input.shock.until <= input.at ? input.shock : undefined;
  const keys = Object.keys(input.pools)
    .filter((key) => input.references[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const started =
    input.shock && !ended
      ? undefined
      : drawOutsideShock({
          seed: input.seed,
          day,
          at: input.at,
          commodities: [...new Set(keys.map((key) => input.pools[key]!.commodity))].sort(),
          policy: p,
        });
  const active = started ?? (ended ? undefined : input.shock);
  const moves: OutsidePoolMove[] = [];
  for (const key of keys) {
    const pool = input.pools[key]!;
    const reference = input.references[key]!;
    let currency = pool.currencyReserve;
    if (ended?.commodity === pool.commodity && p.version === OUTSIDE_MARKET_TRADER_VERSION)
      currency /= ended.factor;
    if (started?.commodity === pool.commodity) currency *= started.factor;
    const target =
      reference.currencyReserve * (active?.commodity === pool.commodity ? active.factor : 1);
    const commodityReserve =
      pool.commodityReserve +
      p.dailyReversion * (reference.commodityReserve - pool.commodityReserve);
    // The outside moves whole cents (money-cents-v1, rule 1).
    const currencyReserve = roundCents(currency + p.dailyReversion * (target - currency));
    const commodityDelta = commodityReserve - pool.commodityReserve;
    const currencyDelta = currencyReserve - pool.currencyReserve;
    if (commodityDelta === 0 && currencyDelta === 0) continue;
    moves.push({
      poolKey: key,
      commodity: pool.commodity,
      poolAfter: createAmmPool({ ...pool, commodityReserve, currencyReserve }),
      commodityDelta,
      currencyDelta,
    });
  }
  return {
    day,
    ...(ended ? { shockEnded: ended } : {}),
    ...(started ? { shockStarted: started } : {}),
    moves,
  };
}
