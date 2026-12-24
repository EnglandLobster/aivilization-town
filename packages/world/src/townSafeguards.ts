import { createEventEnvelope, refusalLine } from '@aivilization/sim-core';
import { AMM_EXECUTION_VERSION, getSpotPrice } from '@aivilization/economy';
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
 * - `ammExecution` (amm-execution-v1): market trades round against the trader and honor the
 *   trader's slippage limits; a budget buy spends an exact amount.
 * - `enterpriseClosureTax` (enterprise-closure-dividend-tax-v1): an owner's closure pays dividend
 *   tax on the profit it returns.
 * - `liquidAssets` (liquid-asset-assessment-v1): the safety-net means test counts the deposit a
 *   resident could withdraw, not only the wallet.
 */
export const TOWN_SAFEGUARDS_VERSION = 'town-safeguards-v1';

export type TownSafeguardsPolicy = {
  readonly version: typeof TOWN_SAFEGUARDS_VERSION;
  readonly ammExecution?: typeof AMM_EXECUTION_VERSION;
  readonly enterpriseClosureTax?: EnterpriseClosureDividendTaxPolicy;
  readonly liquidAssets?: LiquidAssetAssessmentPolicy;
};

export type TownSafeguardsState = {
  readonly policy: TownSafeguardsPolicy;
  readonly enabledAt: number;
};

export type TownSafeguardsEnabledPayload = {
  readonly policy: TownSafeguardsPolicy;
};

const POLICY_KEYS = ['version', 'ammExecution', 'enterpriseClosureTax', 'liquidAssets'] as const;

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
  if (policy.ammExecution !== undefined && policy.ammExecution !== AMM_EXECUTION_VERSION)
    fail('ammExecution');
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
    },
  };
}

/** Throws on a stored policy the code does not run. */
export function assertTownSafeguardsState(w: WorldProjection): void {
  const s = w.townSafeguards;
  if (!s) return;
  assertTownSafeguardsPolicy(s.policy);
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
 * What a closing firm's stock is worth for the closure tax: each commodity at the
 * geometric mean of the pools' spots. Commodities with no pool are worth nothing here. Pure and deterministic: keys are visited in order.
 */
export function closureInventoryValue(
  w: WorldProjection,
  inventory: Readonly<Record<string, number>>,
): number {
  let value = 0;
  for (const commodity of Object.keys(inventory).sort()) {
    const quantity = inventory[commodity] ?? 0;
    if (!(quantity > 0)) continue;
    const spots = Object.keys(w.marketPools)
      .sort()
      .filter((key) => w.marketPools[key]!.commodity === commodity)
      .map((key) => getSpotPrice(w.marketPools[key]!));
    if (spots.length === 0) continue;
    const price = Math.exp(spots.reduce((sum, p) => sum + Math.log(p), 0) / spots.length);
    value += quantity * price;
  }
  return value;
}
