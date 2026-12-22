import { createEventEnvelope, refusalLine } from '@aivilization/sim-core';
import {
  AMM_EXECUTION_VERSION,
  assertTwapAccumulator,
  createTwapAccumulator,
  getSpotPrice,
  observeTwapPool,
  outsideReferencePrice,
  queryTwap,
  validateExternalTradePolicy,
  validatePriceIndexWinsorPolicy,
  validateTwapPolicy,
  type ExternalTradePolicy,
  type PriceIndexWinsorPolicy,
  type TwapAccumulator,
  type TwapPolicy,
} from '@aivilization/economy';
import {
  assertEnterpriseClosureDividendTaxPolicy,
  type EnterpriseClosureDividendTaxPolicy,
} from '@aivilization/enterprise';
import {
  CREDIT_RISK_POLICY,
  decideStartTimeWeightedDepositAccrual,
  LIQUID_ASSET_ASSESSMENT_POLICY,
  type LiquidAssetAssessmentPolicy,
} from '@aivilization/credit';
import { tradeFactsEqual } from '@aivilization/commerce';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

/**
 * Town safeguards (phase A): mechanism versions that close known exploits of the economy and the
 * public purse, each optional and named by its own policy version, recorded once in the world by
 * `TownSafeguardsEnabled` (at founding, or as an explicit opt-in of an existing town). A town that
 * never enabled them settles exactly as before: every reader falls back to its v0/v1 path when its
 * entry is absent.
 *
 * - `twap` (amm-twap-v1): every market pool carries a time-weighted price accumulator, updated in
 *   the events that already move the pool (no events of its own).
 * - `externalTrade` (external-trade-v2): exports and imports are priced over the balance path from
 *   an anchor a resident cannot move by trading (the outside's reference or a TWAP), the same
 *   anchor in every region.
 * - `ammExecution` (amm-execution-v1): market trades round against the trader and honor the
 *   trader's slippage limits; a budget buy spends an exact amount.
 * - `priceIndex` (price-index-winsorized-v1): each commodity's ratio in the price index is bounded.
 * - `enterpriseClosureTax` (enterprise-closure-dividend-tax-v1): an owner's closure pays dividend
 *   tax on the profit it returns.
 * - `liquidAssets` (liquid-asset-assessment-v1): the safety-net means test counts the deposit a
 *   resident could withdraw, not only the wallet.
 */
export const TOWN_SAFEGUARDS_VERSION = 'town-safeguards-v1';

export type TownSafeguardsPolicy = {
  readonly version: typeof TOWN_SAFEGUARDS_VERSION;
  readonly twap?: TwapPolicy;
  readonly externalTrade?: ExternalTradePolicy;
  readonly ammExecution?: typeof AMM_EXECUTION_VERSION;
  readonly priceIndex?: PriceIndexWinsorPolicy;
  readonly enterpriseClosureTax?: EnterpriseClosureDividendTaxPolicy;
  readonly liquidAssets?: LiquidAssetAssessmentPolicy;
};

export type TownSafeguardsState = {
  readonly policy: TownSafeguardsPolicy;
  readonly enabledAt: number;
  /** amm-twap-v1: one accumulator per market pool key (present iff `policy.twap`). */
  readonly twap?: Readonly<Record<string, TwapAccumulator>>;
};

export type TownSafeguardsEnabledPayload = {
  readonly policy: TownSafeguardsPolicy;
};

const POLICY_KEYS = [
  'version',
  'twap',
  'externalTrade',
  'ammExecution',
  'priceIndex',
  'enterpriseClosureTax',
  'liquidAssets',
] as const;

/** Throws `invalid-town-safeguards:<entry>`. */
export function assertTownSafeguardsPolicy(policy: TownSafeguardsPolicy): void {
  const fail = (entry: string): never => {
    throw new Error(`invalid-town-safeguards:${entry}`);
  };
  if (typeof policy !== 'object' || policy === null || Array.isArray(policy)) fail('shape');
  if (policy.version !== TOWN_SAFEGUARDS_VERSION) fail('version');
  for (const key of Object.keys(policy))
    if (!(POLICY_KEYS as readonly string[]).includes(key)) fail(key);
  const check = (entry: string, assert: () => void) => {
    try {
      assert();
    } catch {
      fail(entry);
    }
  };
  if (policy.twap !== undefined) check('twap', () => validateTwapPolicy(policy.twap!));
  if (policy.externalTrade !== undefined) {
    check('externalTrade', () => validateExternalTradePolicy(policy.externalTrade!));
    // A TWAP anchor needs the observer that keeps the TWAP.
    if (policy.externalTrade.referenceAnchor === 'twap' && policy.twap === undefined)
      fail('externalTrade-twap-anchor-requires-twap');
  }
  if (policy.ammExecution !== undefined && policy.ammExecution !== AMM_EXECUTION_VERSION)
    fail('ammExecution');
  if (policy.priceIndex !== undefined)
    check('priceIndex', () => validatePriceIndexWinsorPolicy(policy.priceIndex!));
  if (policy.enterpriseClosureTax !== undefined)
    check('enterpriseClosureTax', () =>
      assertEnterpriseClosureDividendTaxPolicy(policy.enterpriseClosureTax!),
    );
  if (
    policy.liquidAssets !== undefined &&
    !tradeFactsEqual(policy.liquidAssets, LIQUID_ASSET_ASSESSMENT_POLICY)
  )
    fail('liquidAssets');
}

type Context = {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

/** Enables the town's safeguards once, at the clock's current instant. */
export function enableTownSafeguardsEvent(
  input: Context & { readonly policy: TownSafeguardsPolicy },
): WorldEvent {
  if (input.projection.townSafeguards) throw new Error('town-safeguards-already-enabled');
  assertTownSafeguardsPolicy(input.policy);
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    type: 'TownSafeguardsEnabled' as const,
    payload: { policy: structuredClone(input.policy) } satisfies TownSafeguardsEnabledPayload,
  });
}

function twapAccumulators(
  w: WorldProjection,
  policy: TwapPolicy,
  at: number,
): Record<string, TwapAccumulator> {
  return Object.fromEntries(
    Object.keys(w.marketPools)
      .sort()
      .map((key) => [
        key,
        createTwapAccumulator({ policy, at, price: getSpotPrice(w.marketPools[key]!) }),
      ]),
  );
}

export function applyTownSafeguardsProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'TownSafeguardsEnabled') return undefined;
  const policy = e.payload.policy;
  assertTownSafeguardsPolicy(policy);
  if (w.townSafeguards || e.occurredAt !== w.clock.now)
    throw new Error('invalid-town-safeguards-activation');
  return {
    ...w,
    townSafeguards: {
      policy: structuredClone(policy),
      enabledAt: w.clock.now,
      ...(policy.twap ? { twap: twapAccumulators(w, policy.twap, w.clock.now) } : {}),
    },
  };
}

/**
 * amm-twap-v1, after any event: every pool the event moved is observed at the event's instant with
 * its new spot price. A pool with no accumulator yet starts one. Pure; the identity when nothing
 * moved or the observer is off.
 */
export function observeTownSafeguardsTwap(
  before: WorldProjection,
  after: WorldProjection,
  e: WorldEvent,
): WorldProjection {
  const s = after.townSafeguards;
  if (!s?.twap || !s.policy.twap || after.marketPools === before.marketPools) return after;
  const policy = s.policy.twap;
  let twap: Record<string, TwapAccumulator> | undefined;
  for (const key of Object.keys(after.marketPools).sort()) {
    const pool = after.marketPools[key]!;
    if (before.marketPools[key] === pool) continue;
    const current = s.twap[key];
    twap ??= { ...s.twap };
    if (current === undefined) {
      twap[key] = createTwapAccumulator({
        policy,
        at: e.occurredAt,
        price: getSpotPrice(pool),
      });
      continue;
    }
    // Time never runs backwards for the observer: an event recorded earlier than the last
    // observation is observed at it.
    const at = Math.max(current.lastObservedAt, e.occurredAt);
    twap[key] = observeTwapPool(current, { policy, at, pool });
  }
  return twap ? { ...after, townSafeguards: { ...s, twap } } : after;
}

/** Checks every stored accumulator against the policy (replay audits; throws on a bad state). */
export function assertTownSafeguardsState(w: WorldProjection): void {
  const s = w.townSafeguards;
  if (!s) return;
  assertTownSafeguardsPolicy(s.policy);
  if ((s.twap === undefined) !== (s.policy.twap === undefined))
    throw new Error('invalid-town-safeguards:twap-state');
  if (s.twap && s.policy.twap)
    for (const accumulator of Object.values(s.twap))
      assertTwapAccumulator(accumulator, s.policy.twap);
}

/** The geometric TWAP of one pool at `at` over the policy window; undefined when off or unknown. */
export function marketPoolTwap(
  w: WorldProjection,
  poolKey: string,
  at: number,
): number | undefined {
  const s = w.townSafeguards;
  const accumulator = s?.twap?.[poolKey];
  if (!accumulator || !s?.policy.twap) return undefined;
  return queryTwap(accumulator, {
    policy: s.policy.twap,
    at: Math.max(at, accumulator.lastObservedAt),
  }).geometricMean;
}

/**
 * external-trade-v2 anchors, one per commodity for the whole town: the geometric mean over every
 * pool of the commodity (one per region with regional markets) of its TWAP and of the outside's
 * reference price. A trader in either region is quoted the same anchor at the same instant, so a
 * difference between regional spots and the shared net-export balance cannot be traded against
 * each other. Each is undefined when its source is off or covers no pool of the commodity.
 */
export function townExternalTradeAnchors(
  w: WorldProjection,
  commodity: string,
  at: number,
): { readonly twapPrice?: number; readonly outsideReferencePrice?: number } {
  const keys = Object.keys(w.marketPools)
    .filter((key) => w.marketPools[key]!.commodity === commodity)
    .sort();
  const geometricMean = (values: readonly number[]) =>
    values.length === 0
      ? undefined
      : Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
  const twaps = keys.flatMap((key) => {
    const price = marketPoolTwap(w, key, at);
    return price === undefined ? [] : [price];
  });
  const outside = w.outsideTrader;
  const references = outside
    ? keys.flatMap((key) => {
        const reference = outside.references[key];
        return reference ? [outsideReferencePrice(reference, outside.shock)] : [];
      })
    : [];
  const twapPrice = geometricMean(twaps);
  const outsideReference = geometricMean(references);
  return {
    ...(twapPrice === undefined ? {} : { twapPrice }),
    ...(outsideReference === undefined ? {} : { outsideReferencePrice: outsideReference }),
  };
}

/**
 * credit-v2: opens the time-weighted deposit ledger of the town bank at the clock's instant (every
 * current depositor starts an interest period now). From then on the bank refuses untimed deposit
 * facts; a bank under the resident estate-credit protocol (a v1 rule) cannot start it.
 */
export function startTimeWeightedDepositAccrualEvent(input: Context): WorldEvent {
  const decision = decideStartTimeWeightedDepositAccrual({
    bank: input.projection.bank,
    startedAt: input.projection.clock.now,
    riskPolicy: CREDIT_RISK_POLICY,
  });
  if (decision.status === 'rejected')
    throw new Error(`credit-v2-start-refused:${refusalLine(decision.reason)}`);
  if (input.projection.estateCredit) throw new Error('credit-v2-requires-no-estate-credit');
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    type: 'TimeWeightedDepositAccrualStarted' as const,
    payload: {
      startedAt: input.projection.clock.now,
      policyVersion: CREDIT_RISK_POLICY.version,
    },
  });
}

/**
 * What a closing firm's stock is worth for the closure tax: each commodity at the town's
 * exogenous price (the outside's reference when it trades, else the pools' time-weighted price),
 * else at the geometric mean of the pools' spots. A price a closer cannot move in the same
 * instant, so neither pumping nor dumping a pool shifts the tax base. Commodities with no pool
 * are worth nothing here. Pure and deterministic: keys are visited in order.
 */
export function closureInventoryValue(
  w: WorldProjection,
  inventory: Readonly<Record<string, number>>,
  at: number,
): number {
  let value = 0;
  for (const commodity of Object.keys(inventory).sort()) {
    const quantity = inventory[commodity] ?? 0;
    if (!(quantity > 0)) continue;
    const anchors = townExternalTradeAnchors(w, commodity, at);
    let price = anchors.outsideReferencePrice ?? anchors.twapPrice;
    if (price === undefined) {
      const spots = Object.keys(w.marketPools)
        .sort()
        .filter((key) => w.marketPools[key]!.commodity === commodity)
        .map((key) => getSpotPrice(w.marketPools[key]!));
      if (spots.length === 0) continue;
      price = Math.exp(spots.reduce((sum, p) => sum + Math.log(p), 0) / spots.length);
    }
    value += quantity * price;
  }
  return value;
}
