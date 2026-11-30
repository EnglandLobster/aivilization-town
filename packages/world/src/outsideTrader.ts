import { createEventEnvelope } from '@aivilization/sim-core';
import {
  assertOutsideTraderPolicy,
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  decideOutsideMarketDay,
  economicAccount,
  outsideSpreadAmount,
  type AccountingTransaction,
  type EconomicAccount,
  type OutsideMarketDay,
  type OutsideReference,
  type OutsideShock,
  type OutsideTraderPolicy,
} from '@aivilization/economy';
import { tradeFactsEqual, type CommerceEvent, type CommerceState } from '@aivilization/commerce';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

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
  /** Public price record: the latest completed orders per commodity (services: `service`). */
  readonly townPrices: Readonly<Record<string, readonly TownPriceEntry[]>>;
};
export type OutsideTraderEnabledPayload = {
  readonly policy: OutsideTraderPolicy;
  readonly seed: string;
  readonly references: Readonly<Record<string, OutsideReference>>;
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
};

type Context = {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

/** Enabled at founding: every outside pool's reserves as they are now become its reference. */
export function enableOutsideTraderEvent(
  input: Context & { readonly policy: OutsideTraderPolicy; readonly seed: string },
): WorldEvent {
  if (input.projection.outsideTrader) throw Error('outside-trader-already-enabled');
  assertOutsideTraderPolicy(input.policy);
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

/** The spread on an AgentTrade whose plain market value is `poolAmount`; undefined when off. */
export function outsideSpreadCharge(
  w: WorldProjection,
  input: { readonly eventId: string; readonly payer: EconomicAccount; readonly poolAmount: number },
): OutsideSpreadCharge | undefined {
  const s = w.outsideTrader;
  if (!s) return undefined;
  const amount = outsideSpreadAmount(input.poolAmount, s.policy);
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

/** Checks a recorded spread against the policy in force and returns its effect on circulation. */
export function assertOutsideSpreadCharge(
  w: WorldProjection,
  charge: OutsideSpreadCharge,
  input: { readonly eventId: string; readonly payer: EconomicAccount; readonly poolAmount: number },
): number {
  if (!tradeFactsEqual(charge, outsideSpreadCharge(w, input)))
    throw Error('invalid-outside-spread');
  return calculateCirculatingMoneyDelta(charge.transaction);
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
    townPrices: s.townPrices,
  };
  return { ...w, marketPools, outsideTrader: next };
}
