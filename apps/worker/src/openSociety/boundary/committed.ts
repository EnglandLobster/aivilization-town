import {
  addBoundaryFlow,
  balanceOfPaymentsReportFromFold,
  boundaryFlowOfAmount,
  boundaryFlowsOfTransaction,
  type BoundaryFlow,
  type BoundaryFlowCategory,
  type BoundaryFlowDirection,
} from '@aivilization/economy';
import { accountingTransactions } from '../moneyTrace';
import type { WorldEvent, WorldProjection } from '@aivilization/world';
import type { BalanceOfPaymentsState } from './types';

const EPSILON = 1e-9;

type Payload = Readonly<Record<string, unknown>>;

const payloadOf = (event: WorldEvent): Payload => event.payload;
const stringOf = (payload: Payload, key: string): string | undefined => {
  const value = payload[key];
  return typeof value === 'string' ? value : undefined;
};

/**
 * Flows the projection records without an accounting transaction in the event payload. Each case
 * mirrors exactly one reducer in `@aivilization/world`; a shape this ACL does not understand still
 * reconciles, but as an explicitly named `unclassified` flow so a real finding cannot hide.
 */
function residualFlow(input: {
  readonly event: WorldEvent;
  readonly remaining: number;
  readonly reason: string;
}): BoundaryFlow {
  const { event, remaining } = input;
  const payload = payloadOf(event);
  const direction: BoundaryFlowDirection = remaining > 0 ? 'in' : 'out';
  const amount = Math.abs(remaining);
  const base = {
    at: event.occurredAt,
    transactionId: `${event.id}:residual`,
    direction,
    amount,
  } as const;
  const flow = (
    category: BoundaryFlowCategory,
    accountId: string,
    sector: string,
    reason: string,
    commodity?: string,
  ): BoundaryFlow =>
    boundaryFlowOfAmount({
      ...base,
      category,
      accountId,
      sector,
      reason,
      ...(commodity === undefined ? {} : { commodity }),
    });
  const commodity = stringOf(payload, 'commodityName');
  switch (event.type) {
    case 'TradeExecuted':
      return flow('goods', `market:${commodity ?? 'unknown'}`, 'market', 'trade', commodity);
    case 'ExternalTradeExecuted':
      return flow(
        'goods',
        'external:external-market',
        'external',
        `external-trade-${stringOf(payload, 'direction') ?? 'unknown'}`,
        commodity,
      );
    case 'AgentRegistered':
      return flow(
        'monetary-authority',
        'monetary-authority:runtime-registration',
        'monetary-authority',
        'runtime-agent-registration',
      );
    case 'WagePaid':
      return flow(
        'monetary-authority',
        'monetary-authority:system',
        'monetary-authority',
        'minted-wage',
      );
    case 'SubsidyPaid':
      return flow(
        'monetary-authority',
        'monetary-authority:system',
        'monetary-authority',
        'minted-subsidy',
      );
    case 'PensionPaid':
      return flow(
        'monetary-authority',
        'monetary-authority:system',
        'monetary-authority',
        'minted-pension',
      );
    case 'AgentDied':
    case 'AgentEmigrated':
      return flow(
        'monetary-authority',
        'external:departure-estate',
        'external',
        'departure-estate-burned',
      );
    case 'EnterpriseClosed':
      return flow(
        'monetary-authority',
        'external:departure-estate',
        'external',
        'enterprise-owner-departure-burned',
      );
    case 'AgentOwnershipArrived':
      return flow('transfers', 'external:partition', 'external', 'partition-arrival');
    case 'AgentOwnershipDeparted':
      return flow('transfers', 'external:partition', 'external', 'partition-departure');
    case 'ResidentialUpkeepCharged':
      return flow('services', 'external:housing-maintenance', 'external', 'residential-upkeep');
    case 'MedicalTreatmentCharged':
      return flow('services', 'external:medical-services', 'external', 'medical-treatment');
    case 'EducationInvestmentPaid':
      return flow('services', 'external:education-services', 'external', 'education-investment');
    case 'EducationCompulsoryFeeCovered':
      return flow(
        'services',
        'external:education-services',
        'external',
        'compulsory-education-self-payment',
      );
    case 'ResidentialTierUpgraded':
      return flow(
        'services',
        'external:housing-construction',
        'external',
        'residential-tier-upgrade',
      );
    default:
      return flow('unclassified', `event:${event.type}`, 'unknown', input.reason);
  }
}

/**
 * The flows of one committed world event. The accounting transactions the event carries are the
 * primary source; anything the projection changed in the money supply but did not record as a
 * transaction is reconstructed from the event's own recorded facts and is zero when the two agree.
 */
export function committedWorldEventFlows(input: {
  readonly event: WorldEvent;
  readonly before: WorldProjection;
  readonly after: WorldProjection;
}): BoundaryFlow[] {
  const { event, before, after } = input;
  const payload = payloadOf(event);
  const commodity =
    event.type === 'TradeExecuted' || event.type === 'ExternalTradeExecuted'
      ? stringOf(payload, 'commodityName')
      : undefined;
  const flows = accountingTransactions(event.payload).flatMap((transaction) =>
    boundaryFlowsOfTransaction(transaction, {
      at: event.occurredAt,
      ...(commodity === undefined ? {} : { commodity }),
    }),
  );
  // Passive time records upkeep as a map, not as a transaction (the reducer charges it directly).
  if (event.type === 'ResidentTimeSettled') {
    const upkeep = payload.upkeep;
    if (upkeep !== null && typeof upkeep === 'object' && !Array.isArray(upkeep))
      for (const [agentId, amount] of Object.entries(upkeep as Record<string, unknown>))
        if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0)
          flows.push(
            boundaryFlowOfAmount({
              at: event.occurredAt,
              transactionId: `${event.id}:upkeep:${agentId}`,
              reason: 'residential-upkeep',
              direction: 'out',
              category: 'services',
              amount,
              accountId: 'external:housing-maintenance',
              sector: 'external',
            }),
          );
  }
  const embeddedNet = flows.reduce(
    (sum, flow) => sum + (flow.direction === 'in' ? flow.amount : -flow.amount),
    0,
  );
  const delta = after.moneySupply - before.moneySupply;
  const remaining = delta - embeddedNet;
  if (Math.abs(remaining) > EPSILON * Math.max(1, Math.abs(delta), Math.abs(embeddedNet)))
    return [
      ...flows,
      residualFlow({
        event,
        remaining,
        reason: `unrecorded:${event.type}`,
      }),
    ];
  return flows;
}

/** One applied event updates the fold by its own entries; O(entries), never a population scan. */
export function applyCommittedWorldEvent(
  state: BalanceOfPaymentsState,
  input: {
    readonly event: WorldEvent;
    readonly before: WorldProjection;
    readonly after: WorldProjection;
  },
): BalanceOfPaymentsState {
  const flows = committedWorldEventFlows(input);
  if (flows.length === 0 && input.after.moneySupply === input.before.moneySupply) {
    return state;
  }
  let fold = state.fold;
  for (const flow of flows) fold = addBoundaryFlow(fold, flow);
  return {
    ...state,
    fold,
    moneySupplyChange:
      state.moneySupplyChange + (input.after.moneySupply - input.before.moneySupply),
    window: {
      from: state.window.from,
      to: Math.max(state.window.to, input.event.occurredAt),
    },
  };
}

/** The report a resident reads through the government app, derived from the stored fold. */
export function balanceOfPaymentsReportOf(state: BalanceOfPaymentsState) {
  return balanceOfPaymentsReportFromFold({
    fold: state.fold,
    source: state.source,
    evidence: 'live-town',
    window: state.window,
    currency: state.currency,
    moneySupplyChange: state.moneySupplyChange,
  });
}
