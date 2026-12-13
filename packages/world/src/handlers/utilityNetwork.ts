/**
 * `utility-network-v1` world handlers (Track U).
 *
 * `world` owns no network formula: it reads the ledger, passes the definition law to the premises
 * decisions, and returns the fact payloads a caller commits. The real availability port below reads
 * committed ration facts, so a process that depends on water or power sees the actual constrained
 * amount rather than an efficiency multiplier.
 */
import {
  emptyUtilityNetworkLedger,
  planNetworkPeriod,
  networkBillsFor,
  networkCapacityAt,
  type NetworkBillDraft,
  type NetworkCustomerKind,
  type NetworkPeriodInput,
  type NetworkPeriodPlan,
  type NetworkTariff,
  type RationingRule,
  type UtilityNetworkLaw,
  type UtilityNetworkLedger,
} from '@aivilization/premises';
import {
  assertPublicUtilityRationingTerms,
  assertPublicUtilityTariffTerms,
  type PublicUtilityRationingTerms,
  type PublicUtilityTariffTerms,
} from '@aivilization/governance';
import type { NetworkAvailabilityPort } from '../w2aPorts';
import type { WorldProjection } from '../projection';

/** The ledger of a town that enabled the feature, or `undefined` when it did not. */
export function utilityNetworkLedgerOf(
  projection: WorldProjection,
): UtilityNetworkLedger | undefined {
  return projection.premises?.utilityNetwork;
}

/** Opens the feature on a town whose premises aggregate exists. */
export function enableUtilityNetwork(
  projection: WorldProjection,
  law: UtilityNetworkLaw,
  customerKinds: Readonly<Record<string, NetworkCustomerKind>>,
): WorldProjection {
  const premises = projection.premises;
  if (premises === undefined) throw new Error('utility-network-needs-premises');
  if (premises.utilityNetwork !== undefined) throw new Error('utility-network-already-enabled');
  return {
    ...projection,
    premises: { ...premises, utilityNetwork: emptyUtilityNetworkLedger(law, customerKinds) },
  };
}

/** The published public tariff rows, converted to the premises law rows (D16). */
export function networkTariffsFromPublic(
  terms: PublicUtilityTariffTerms,
): readonly NetworkTariff[] {
  assertPublicUtilityTariffTerms(terms);
  return terms.items.map((item) => ({
    carrier: item.carrier,
    meteredUnitPrice: item.meteredUnitPrice,
    flatMonthlyPrice: item.flatMonthlyPrice,
    outsideUnitPrice: item.outsideUnitPrice,
  }));
}

/**
 * The published rationing rows, converted to the Wave 0 rule shape. A proportional rule carries an
 * empty order, which is exactly how the settlement code identifies an equal brownout.
 */
export function networkRationingFromPublic(
  terms: PublicUtilityRationingTerms,
): readonly RationingRule[] {
  assertPublicUtilityRationingTerms(terms);
  return terms.rules.map((rule) => ({
    ruleId: rule.ruleId,
    carrier: rule.carrier,
    priorityOrder: rule.mode === 'priority' ? [...rule.priorityOrder] : [],
    publishedAt: rule.publishedAt,
  }));
}

/** Writes a ledger back into the projection without inventing any other change. */
export function withUtilityNetworkLedger(
  projection: WorldProjection,
  ledger: UtilityNetworkLedger,
): WorldProjection {
  const premises = projection.premises;
  if (premises === undefined) throw new Error('utility-network-needs-premises');
  return { ...projection, premises: { ...premises, utilityNetwork: ledger } };
}

export type UtilityPeriodOutcome = {
  readonly plan: NetworkPeriodPlan;
  readonly bills: readonly NetworkBillDraft[];
  readonly periodFact: {
    readonly carrier: string;
    readonly periodStart: number;
    readonly periodEnd: number;
    readonly produced: number;
    readonly purchased: number;
    readonly used: number;
    readonly loss: number;
    readonly outsideCost: number;
    readonly ruleId?: string;
  };
  readonly rationFacts: readonly {
    readonly connectionId: string;
    readonly at: number;
    readonly change: 'rationed';
    readonly carrier: string;
    readonly ruleId: string;
    readonly quantity: number;
  }[];
  readonly outsideFact?: {
    readonly carrier: string;
    readonly at: number;
    readonly quantity: number;
    readonly amount: number;
    readonly counterpartyId: string;
    readonly period: string;
  };
};

/**
 * Plans one period from committed ledger facts. It changes nothing; the caller commits the returned
 * payloads. Demand is supplied by the caller from its own activity facts, never synthesized here.
 */
export function planUtilityPeriodInWorld(
  projection: WorldProjection,
  input: NetworkPeriodInput,
): UtilityPeriodOutcome {
  const ledger = utilityNetworkLedgerOf(projection);
  if (ledger === undefined) throw new Error('utility-network-not-enabled');
  const plan = planNetworkPeriod(ledger, input);
  const bills = networkBillsFor(ledger, plan);
  const rationFacts =
    plan.mode === 'normal'
      ? []
      : plan.allocations
          .filter((allocation) => allocation.unmet > 0)
          .map((allocation) => ({
            connectionId: allocation.connectionId,
            at: input.periodEnd,
            change: 'rationed' as const,
            carrier: input.carrier,
            ruleId: plan.ruleId ?? 'published-rule',
            quantity: allocation.allocated,
          }));
  return {
    plan,
    bills,
    periodFact: {
      carrier: plan.carrier,
      periodStart: plan.periodStart,
      periodEnd: plan.periodEnd,
      produced: plan.produced,
      purchased: plan.purchased,
      used: plan.used,
      loss: plan.loss,
      outsideCost: plan.outsideCost,
      ...(plan.ruleId === undefined ? {} : { ruleId: plan.ruleId }),
    },
    rationFacts,
    ...(plan.purchased === 0
      ? {}
      : {
          outsideFact: {
            carrier: plan.carrier,
            at: input.periodEnd,
            quantity: plan.purchased,
            amount: plan.outsideCost,
            counterpartyId: 'network-outside',
            period: `${input.periodStart}-${input.periodEnd}`,
          },
        }),
  };
}

/**
 * The real network-availability binding. `available` is the committed ration allocation for the
 * connection at or before `at`; without a ration it is the connection's share of the effective
 * capacity. Feature off means `0`, never an optimistic fallback.
 */
export function createNetworkAvailabilityPort(
  projection: Pick<WorldProjection, 'premises'>,
): NetworkAvailabilityPort {
  return {
    available: (connectionId, at) => {
      const ledger = projection.premises?.utilityNetwork;
      if (ledger === undefined) return 0;
      const connection = ledger.connections[connectionId];
      if (connection === undefined || connection.activeAt === undefined) return 0;
      const latest = ledger.rations
        .filter((ration) => ration.connectionId === connectionId && ration.at <= at)
        .sort((left, right) => left.at - right.at)
        .at(-1);
      if (latest?.allocated !== undefined) return latest.allocated;
      const active = Object.values(ledger.connections).filter(
        (entry) => entry.carrier === connection.carrier && entry.activeAt !== undefined,
      );
      const capacity = networkCapacityAt(ledger, connection.carrier, at);
      return Math.floor(capacity / Math.max(1, active.length));
    },
  };
}

/** A narrow read for a dependent process: units of a carrier a connection can draw on. */
export function networkAvailableAt(
  projection: Pick<WorldProjection, 'premises'>,
  connectionId: string,
  at: number,
): number {
  return createNetworkAvailabilityPort(projection).available(connectionId, at);
}

/**
 * Committed utility-network rationing limit for an enterprise at `at`.
 *
 * Returns `undefined` when the town has no utility network or the enterprise has no active rationed
 * connection (unconstrained). When any active connection has a committed ration (`NetworkRationed`),
 * returns the tightest `allocated` unit cap (`0` means outage — production cannot run).
 * Shared by `residentLabor` and the generation-2 menu so world and menu never diverge.
 */
export function enterpriseUtilityLimit(
  projection: Pick<WorldProjection, 'premises'>,
  enterpriseId: string,
  at: number,
): { readonly blocked: boolean; readonly carrier: string; readonly maxUnits: number } | undefined {
  const ledger = projection.premises?.utilityNetwork;
  if (ledger === undefined) return undefined;
  let tightest:
    | { readonly blocked: boolean; readonly carrier: string; readonly maxUnits: number }
    | undefined;
  for (const connection of Object.values(ledger.connections)) {
    if (connection.accountId !== enterpriseId || connection.activeAt === undefined) continue;
    const latest = ledger.rations
      .filter((ration) => ration.connectionId === connection.connectionId && ration.at <= at)
      .sort((left, right) => left.at - right.at)
      .at(-1);
    if (latest?.allocated === undefined) continue;
    const available = networkAvailableAt(projection, connection.connectionId, at);
    const candidate = {
      blocked: available <= 0,
      carrier: connection.carrier,
      maxUnits: Math.max(0, Math.floor(available)),
    };
    if (tightest === undefined || candidate.maxUnits < tightest.maxUnits) tightest = candidate;
  }
  return tightest;
}
