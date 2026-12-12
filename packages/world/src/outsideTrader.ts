import { createEventEnvelope } from '@aivilization/sim-core';
import {
  assertOutsideDirectionalFeePolicy,
  assertOutsideTraderPolicy,
  buyFromPool,
  calculateCirculatingMoneyDelta,
  createAmmPool,
  createMoneyTransfer,
  decideOutsideDirectionalFee,
  decideOutsideMarketDay,
  economicAccount,
  executeAmmBuy,
  executeAmmSell,
  getSpotPrice,
  outsideSpreadAmount,
  sellToPool,
  type AccountingTransaction,
  type AmmPool,
  type AmmTradeResult,
  type EconomicAccount,
  type OutsideDirectionalFeePolicy,
  type OutsideMarketDay,
  type OutsideReference,
  type OutsideShock,
  type OutsideTraderPolicy,
} from '@aivilization/economy';
import { tradeFactsEqual, type CommerceEvent, type CommerceState } from '@aivilization/commerce';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { resolveMarketPoolKey } from './regionalMarkets';

/** The outside world's own account: spreads, outside supply and outside demand cross it. */
export const OUTSIDE_MARKET_ACCOUNT = economicAccount('external', 'outside-market');

/** One completed resident-to-resident order in the public price record. No names. */
export type TownPriceEntry = {
  readonly kind: 'goods' | 'service';
  readonly commodity: string;
  readonly unitPrice: number;
  readonly quantity: number;
  readonly at: number;
};
/** World side of outside-market-trader-v1 (rules: `@aivilization/economy` outsideTrader). */
export type OutsideTraderState = {
  readonly policy: OutsideTraderPolicy;
  /** The town seed: shocks are drawn from it and the day. */
  readonly seed: string;
  readonly foundedAt: number;
  /** The latest settled outside day boundary; `foundedAt` before the first. */
  readonly settledAt: number;
  /** Reserves each pool reverts toward, by pool key, as they were at founding. */
  readonly references: Readonly<Record<string, OutsideReference>>;
  readonly shock?: OutsideShock;
  /** The latest shock that has ended. */
  readonly lastShock?: OutsideShock;
  /** outside-directional-fee-v1: absent keeps the static spread. */
  readonly fee?: OutsideDirectionalFeePolicy;
  /** Public price record: the latest completed orders per commodity (services: `service`). */
  readonly townPrices: Readonly<Record<string, readonly TownPriceEntry[]>>;
};
export type OutsideTraderEnabledPayload = {
  readonly policy: OutsideTraderPolicy;
  readonly seed: string;
  readonly references: Readonly<Record<string, OutsideReference>>;
  readonly fee?: OutsideDirectionalFeePolicy;
};
export type OutsideMarketSettledPayload = OutsideMarketDay & {
  readonly policyVersion: OutsideTraderPolicy['version'];
  readonly at: number;
  /** Outside money in or out of each moved pool's market account (none moves circulation). */
  readonly transactions: readonly AccountingTransaction[];
};
/** What the outside kept on one AgentTrade: paid by the trader to the outside account. */
export type OutsideSpreadCharge = {
  readonly policyVersion: OutsideTraderPolicy['version'];
  readonly halfSpread: number;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  /** Only outside-directional-fee-v1. */
  readonly directional?: {
    readonly version: 'outside-directional-fee-v1';
    readonly poolKey: string;
    readonly side: 'buy' | 'sell';
    readonly anchor: number;
    readonly anchorBase: number;
    readonly band: { readonly low: number; readonly high: number };
    readonly spotBefore: number;
    readonly spotAfter: number;
    readonly correctiveFee: number;
    readonly awayFee: number;
  };
};

type Context = {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

/** Enabled at founding: every outside pool's reserves as they are now become its reference. */
export function enableOutsideTraderEvent(
  input: Context & {
    readonly policy: OutsideTraderPolicy;
    readonly seed: string;
    readonly fee?: OutsideDirectionalFeePolicy;
  },
): WorldEvent {
  if (input.projection.outsideTrader) throw Error('outside-trader-already-enabled');
  assertOutsideTraderPolicy(input.policy);
  if (input.fee !== undefined) assertOutsideDirectionalFeePolicy(input.fee, input.policy);
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    type: 'OutsideTraderEnabled' as const,
    payload: {
      policy: structuredClone(input.policy),
      seed: input.seed,
      references: currentReferences(input.projection),
      ...(input.fee === undefined ? {} : { fee: structuredClone(input.fee) }),
    } satisfies OutsideTraderEnabledPayload,
  });
}

function currentReferences(w: WorldProjection): Record<string, OutsideReference> {
  return Object.fromEntries(
    Object.entries(w.marketPools)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, pool]) => [
        key,
        {
          commodity: pool.commodity,
          commodityReserve: pool.commodityReserve,
          currencyReserve: pool.currencyReserve,
        },
      ]),
  );
}

/** The next outside day boundary; undefined when the policy is off. */
export function nextOutsideMarketBoundary(w: WorldProjection): number | undefined {
  const s = w.outsideTrader;
  return s && s.settledAt + s.policy.intervalMs;
}

function decide(w: WorldProjection): OutsideMarketDay {
  const s = w.outsideTrader!;
  return decideOutsideMarketDay({
    policy: s.policy,
    seed: s.seed,
    foundedAt: s.foundedAt,
    at: w.clock.now,
    pools: w.marketPools,
    references: s.references,
    shock: s.shock,
  });
}

function moveTransactions(eventId: string, day: OutsideMarketDay): AccountingTransaction[] {
  return day.moves.flatMap((move) =>
    move.currencyDelta === 0
      ? []
      : [
          createMoneyTransfer({
            transactionId: `${eventId}:${move.poolKey}`,
            reason: move.currencyDelta > 0 ? 'outside-supply' : 'outside-demand',
            ...(move.currencyDelta > 0
              ? { from: OUTSIDE_MARKET_ACCOUNT, to: economicAccount('market', move.poolKey) }
              : { from: economicAccount('market', move.poolKey), to: OUTSIDE_MARKET_ACCOUNT }),
            amount: Math.abs(move.currencyDelta),
          }),
        ],
  );
}

/** The outside's day at the boundary the clock stands on: reversion and shocks, one event. */
export function outsideMarketSettledEvent(input: Context): WorldEvent {
  const w = input.projection;
  if (!w.outsideTrader) throw Error('outside-trader-not-enabled');
  if (w.clock.now !== nextOutsideMarketBoundary(w)) throw Error('outside-market-not-at-boundary');
  const day = decide(w);
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'OutsideMarketSettled' as const,
    payload: {
      policyVersion: w.outsideTrader.policy.version,
      at: w.clock.now,
      ...day,
      transactions: moveTransactions(input.requestId, day),
    } satisfies OutsideMarketSettledPayload,
  });
}

/**
 * The town-wide outside anchors of one commodity: the geometric mean over every pool of the
 * commodity that has a founding reference, of the reference price (with the active shock) and of
 * the unshocked reference. One pool is its own anchor; regions share the same anchor at an
 * instant. Undefined when the trader is off or no pool of the commodity has a reference.
 * Keys are visited in order.
 */
export function townOutsideAnchors(
  w: WorldProjection,
  commodity: string,
): { readonly anchor: number; readonly anchorBase: number } | undefined {
  const s = w.outsideTrader;
  if (!s) return undefined;
  const keys = Object.keys(w.marketPools)
    .filter((key) => w.marketPools[key]!.commodity === commodity && s.references[key] !== undefined)
    .sort();
  const prices = keys.flatMap((key) => {
    const ref = s.references[key]!;
    const base = ref.currencyReserve / ref.commodityReserve;
    if (!(base > 0) || !Number.isFinite(base)) return [];
    const shocked = s.shock?.commodity === ref.commodity ? base * s.shock.factor : base;
    return [{ base, shocked }];
  });
  if (prices.length === 0) return undefined;
  const geometric = (values: readonly number[]) =>
    Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
  return {
    anchor: geometric(prices.map((p) => p.shocked)),
    anchorBase: geometric(prices.map((p) => p.base)),
  };
}

/**
 * Rebuild a pool carrying `spot` (its invariant is not read by the fee integral). The currency side
 * is whole cents (`money-cents-v1`), so the spot is carried by a million-cent reserve and the
 * matching goods reserve.
 */
function poolAtSpot(pool: AmmPool, spot: number): AmmPool {
  const currencyReserve = Math.max(1, Math.round(spot * 1_000_000));
  return createAmmPool({ ...pool, commodityReserve: currencyReserve / spot, currencyReserve });
}

function directionalCharge(
  w: WorldProjection,
  s: NonNullable<WorldProjection['outsideTrader']>,
  input: {
    readonly eventId: string;
    readonly payer: EconomicAccount;
    readonly poolAmount: number;
    readonly side: 'buy' | 'sell';
    readonly poolKey: string;
    readonly poolAfter: AmmPool;
  },
): OutsideSpreadCharge | 'static' | undefined {
  if (!s.fee) throw Error('outside-directional-fee-not-enabled');
  const poolBefore = w.marketPools[input.poolKey];
  if (!poolBefore) throw Error('outside-directional-fee-unknown-pool');
  const anchors = townOutsideAnchors(w, poolBefore.commodity);
  // No reference price: the pool keeps the plain static spread, as before the fee existed.
  if (!anchors) return 'static';
  const quote = decideOutsideDirectionalFee({
    trader: s.policy,
    fee: s.fee,
    side: input.side,
    poolBefore,
    poolAfter: input.poolAfter,
    anchor: anchors.anchor,
    anchorBase: anchors.anchorBase,
  });
  if (!(quote.fee > 0)) return undefined;
  return {
    policyVersion: s.policy.version,
    halfSpread: s.policy.halfSpread,
    amount: quote.fee,
    transaction: createMoneyTransfer({
      transactionId: `${input.eventId}:outside-spread`,
      reason: 'outside-market-spread',
      from: input.payer,
      to: OUTSIDE_MARKET_ACCOUNT,
      amount: quote.fee,
    }),
    directional: {
      version: 'outside-directional-fee-v1',
      poolKey: input.poolKey,
      side: input.side,
      anchor: anchors.anchor,
      anchorBase: anchors.anchorBase,
      band: { low: quote.band.low, high: quote.band.high },
      spotBefore: quote.spotBefore,
      spotAfter: quote.spotAfter,
      correctiveFee: quote.correctiveFee,
      awayFee: quote.awayFee,
    },
  };
}

/** The spread on an AgentTrade whose plain market value is `poolAmount`; undefined when off. */
export function outsideSpreadCharge(
  w: WorldProjection,
  input: {
    readonly eventId: string;
    readonly payer: EconomicAccount;
    readonly poolAmount: number;
    /** Required when the directional fee is on; ignored otherwise. */
    readonly side?: 'buy' | 'sell';
    readonly poolKey?: string;
    readonly poolAfter?: AmmPool;
  },
): OutsideSpreadCharge | undefined {
  const s = w.outsideTrader;
  if (!s) return undefined;
  let amount: number;
  if (s.fee) {
    if (input.side === undefined || input.poolKey === undefined || input.poolAfter === undefined)
      throw Error('outside-directional-fee-needs-trade');
    const charge = directionalCharge(w, s, {
      eventId: input.eventId,
      payer: input.payer,
      poolAmount: input.poolAmount,
      side: input.side,
      poolKey: input.poolKey,
      poolAfter: input.poolAfter,
    });
    if (charge !== 'static') return charge;
    amount = outsideSpreadAmount(input.poolAmount, s.policy);
  } else {
    amount = outsideSpreadAmount(input.poolAmount, s.policy);
  }
  if (!(amount > 0)) return undefined;
  return {
    policyVersion: s.policy.version,
    halfSpread: s.policy.halfSpread,
    amount,
    transaction: createMoneyTransfer({
      transactionId: `${input.eventId}:outside-spread`,
      reason: 'outside-market-spread',
      from: input.payer,
      to: OUTSIDE_MARKET_ACCOUNT,
      amount,
    }),
  };
}

/**
 * Checks a recorded spread against the policy in force and returns its effect on circulation.
 * A directional charge carries enough recorded facts (`side`, `poolKey`, `spotAfter`) to re-derive
 * the path even when a caller does not pass the trade back in; a caller that does gets the same
 * answer, since the integral reads only `poolBefore` and the two spots.
 */
export function assertOutsideSpreadCharge(
  w: WorldProjection,
  charge: OutsideSpreadCharge,
  input: {
    readonly eventId: string;
    readonly payer: EconomicAccount;
    readonly poolAmount: number;
    readonly side?: 'buy' | 'sell';
    readonly poolKey?: string;
    readonly poolAfter?: AmmPool;
  },
): number {
  let checked = input;
  if (w.outsideTrader?.fee && charge.directional) {
    const d = charge.directional;
    const poolBefore = w.marketPools[d.poolKey];
    const poolAfter =
      input.poolAfter ??
      (poolBefore === undefined ? undefined : poolAtSpot(poolBefore, d.spotAfter));
    checked = {
      ...input,
      side: input.side ?? d.side,
      poolKey: input.poolKey ?? d.poolKey,
      ...(poolAfter === undefined ? {} : { poolAfter }),
    };
  }
  let recomputed: OutsideSpreadCharge | undefined;
  try {
    recomputed = outsideSpreadCharge(w, checked);
  } catch {
    throw Error('invalid-outside-spread');
  }
  if (!tradeFactsEqual(charge, recomputed)) throw Error('invalid-outside-spread');
  return calculateCirculatingMoneyDelta(charge.transaction);
}

/**
 * A read-only quote of one buy or sell against the pool a resident would reach, with the same
 * execution rounding the trade command uses. Undefined when the trader is off or the trade is
 * invalid. `total` is what the resident pays (buy) or receives (sell) including the spread.
 */
export function quoteOutsideTrade(
  w: WorldProjection,
  input: {
    readonly commodity: string;
    readonly regionId?: string;
    readonly side: 'buy' | 'sell';
    readonly quantity: number;
  },
):
  | {
      readonly unitPrice: number;
      readonly total: number;
      readonly poolAmount: number;
      readonly fee: number;
      readonly corrective: boolean;
    }
  | undefined {
  const s = w.outsideTrader;
  if (!s) return undefined;
  const poolKey = resolveMarketPoolKey({ regionId: input.regionId, commodity: input.commodity });
  const pool = w.marketPools[poolKey];
  if (!pool) return undefined;
  const execution = w.townSafeguards?.policy.ammExecution !== undefined;
  let trade: AmmTradeResult;
  try {
    if (input.side === 'buy') {
      if (execution) {
        const result = executeAmmBuy(pool, input.quantity);
        if (result.status !== 'filled') return undefined;
        trade = result.trade;
      } else {
        trade = buyFromPool(pool, input.quantity);
      }
    } else if (execution) {
      const result = executeAmmSell(pool, input.quantity);
      if (result.status !== 'filled') return undefined;
      trade = result.trade;
    } else {
      trade = sellToPool(pool, input.quantity);
    }
  } catch {
    return undefined;
  }
  const poolAmount = input.side === 'buy' ? trade.currencyDelta : -trade.currencyDelta;
  let fee = 0;
  if (s.fee) {
    const charge = directionalCharge(w, s, {
      eventId: 'quote',
      payer: OUTSIDE_MARKET_ACCOUNT,
      poolAmount,
      side: input.side,
      poolKey,
      poolAfter: trade.poolAfter,
    });
    fee = charge === 'static' ? outsideSpreadAmount(poolAmount, s.policy) : (charge?.amount ?? 0);
  }
  const total = input.side === 'buy' ? poolAmount + fee : poolAmount - fee;
  // A sell whose fee reaches the pool amount would pay nothing (or less) after rounding: no quote.
  if (input.side === 'sell' && total <= 0) return undefined;
  const anchors = townOutsideAnchors(w, pool.commodity);
  const spot = getSpotPrice(pool);
  const corrective =
    anchors !== undefined && (input.side === 'buy' ? spot < anchors.anchor : spot > anchors.anchor);
  return {
    unitPrice: total / input.quantity,
    total,
    poolAmount,
    fee,
    corrective,
  };
}

/**
 * The public price record after a commerce commit: each order that became `completed` in it adds
 * one line (kind, commodity, unit price actually paid, quantity, time), newest last, the oldest
 * dropped beyond the policy's limit. Services share one line `service`. O(events in the commit).
 */
export function recordTownPrices(
  s: OutsideTraderState,
  before: CommerceState | undefined,
  events: readonly CommerceEvent[],
  at: number,
): OutsideTraderState {
  let prices = s.townPrices;
  for (const e of events) {
    if (e.type !== 'OrderChanged' || e.order.status !== 'completed') continue;
    if (before?.orders[e.order.id]?.status === 'completed') continue;
    const o = e.order;
    const key = o.kind === 'service' ? 'service' : o.commodity;
    const entry: TownPriceEntry = {
      kind: o.kind,
      commodity: o.commodity,
      unitPrice: (o.paid - o.refunded) / o.quantity,
      quantity: o.quantity,
      at,
    };
    prices = {
      ...prices,
      [key]: [...(prices[key] ?? []), entry].slice(-s.policy.priceRecordLimit),
    };
  }
  return prices === s.townPrices ? s : { ...s, townPrices: prices };
}

export function applyOutsideTraderProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type === 'OutsideTraderEnabled') {
    const p = e.payload;
    assertOutsideTraderPolicy(p.policy);
    if (p.fee !== undefined) assertOutsideDirectionalFeePolicy(p.fee, p.policy);
    if (
      w.outsideTrader ||
      e.occurredAt !== w.clock.now ||
      typeof p.seed !== 'string' ||
      !p.seed ||
      !tradeFactsEqual(p.references, currentReferences(w))
    )
      throw Error('invalid-outside-trader-activation');
    return {
      ...w,
      outsideTrader: {
        policy: structuredClone(p.policy),
        seed: p.seed,
        foundedAt: w.clock.now,
        settledAt: w.clock.now,
        references: structuredClone(p.references),
        townPrices: {},
        ...(p.fee === undefined ? {} : { fee: structuredClone(p.fee) }),
      },
    };
  }
  if (e.type !== 'OutsideMarketSettled') return undefined;
  const s = w.outsideTrader,
    p = e.payload;
  if (
    !s ||
    p.policyVersion !== s.policy.version ||
    p.at !== w.clock.now ||
    e.occurredAt !== w.clock.now ||
    p.at !== nextOutsideMarketBoundary(w)
  )
    throw Error('invalid-outside-market-settlement');
  const day: OutsideMarketDay = {
    day: p.day,
    ...(p.shockEnded ? { shockEnded: p.shockEnded } : {}),
    ...(p.shockStarted ? { shockStarted: p.shockStarted } : {}),
    moves: p.moves,
  };
  if (
    !tradeFactsEqual(day, decide(w)) ||
    !tradeFactsEqual(p.transactions, moveTransactions(e.id, day))
  )
    throw Error('invalid-outside-market-settlement');
  const marketPools = { ...w.marketPools };
  for (const move of day.moves) marketPools[move.poolKey] = move.poolAfter;
  const shock = day.shockStarted ?? (day.shockEnded ? undefined : s.shock);
  const next: OutsideTraderState = {
    policy: s.policy,
    seed: s.seed,
    foundedAt: s.foundedAt,
    settledAt: p.at,
    references: s.references,
    ...(shock ? { shock } : {}),
    ...((day.shockEnded ?? s.lastShock) ? { lastShock: day.shockEnded ?? s.lastShock! } : {}),
    ...(s.fee === undefined ? {} : { fee: s.fee }),
    townPrices: s.townPrices,
  };
  return { ...w, marketPools, outsideTrader: next };
}
