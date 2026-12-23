/**
 * The pure per-event boundary-flow extraction shared by the write-side BoP fold and the read side.
 *
 * It answers one question about one committed world event: which money crossed the town's
 * circulating-set boundary, in which closed-set category, and how much? Accounting transactions
 * carried by the event are the primary source; a money-supply change the event records without a
 * transaction (residential upkeep's map, an event-level delta) is reconstructed from the event's
 * own facts. A shape neither path understands still reconciles, but as an explicitly named
 * `unclassified` flow so a real finding cannot hide.
 *
 * It is deliberately outside the `balance-of-payments` feature directory: it is a pure classifier
 * over `@aivilization/economy` primitives, not the policy, sub-projection or registration. The
 * feature can be removed without removing this shared primitive, and the observation ACL reads the
 * same function so its five-sector map can never disagree with the town's own BoP report.
 */
import {
  boundaryFlowOfAmount,
  boundaryFlowsOfTransaction,
  type BoundaryFlow,
  type BoundaryFlowCategory,
  type BoundaryFlowDirection,
} from '@aivilization/economy';
import { readInterTownTradeState, type WorldProjection } from '@aivilization/world';
import { accountingTransactions } from './moneyTrace';

const EPSILON = 1e-9;

/**
 * The structural event fields this classifier reads. It is deliberately wider than `WorldEvent`
 * so a W1 event a track has implemented but not yet dispatched through the projection core can be
 * classified before integration, against the same closed set.
 */
type BoundaryEvent = {
  readonly id: string;
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly occurredAt: number;
};

type Payload = Readonly<Record<string, unknown>>;

const payloadOf = (event: BoundaryEvent): Payload => event.payload;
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
  readonly event: BoundaryEvent;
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

/** What was bought in the order a payment to or from a neighbour town belongs to. */
function interTownCommodity(event: BoundaryEvent, after: WorldProjection): string | undefined {
  const { contract, contractId } = event.payload as {
    readonly contract?: { readonly commodity?: string };
    readonly contractId?: string;
  };
  return (
    contract?.commodity ??
    (contractId === undefined
      ? undefined
      : readInterTownTradeState(after)?.contracts[contractId]?.commodity)
  );
}

/**
 * The flows of one committed world event. The accounting transactions the event carries are the
 * primary source; anything the projection changed in the money supply but did not record as a
 * transaction is reconstructed from the event's own recorded facts and is zero when the two agree.
 */
export function committedWorldEventFlows(input: {
  readonly event: BoundaryEvent;
  readonly before: WorldProjection;
  readonly after: WorldProjection;
}): BoundaryFlow[] {
  const { event, before, after } = input;
  const payload = payloadOf(event);
  const order: unknown = payload['order'];
  const saleCommodity = (transactionId: string): string | undefined => {
    const sales: unknown = payload['sales'];
    if (event.type !== 'OnlineSalesSettled' || !Array.isArray(sales)) return undefined;
    const sale = (sales as readonly unknown[]).find((entry) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
      const transaction = (entry as Record<string, unknown>)['transaction'];
      return (
        transaction !== null &&
        typeof transaction === 'object' &&
        !Array.isArray(transaction) &&
        (transaction as Record<string, unknown>)['transactionId'] === transactionId
      );
    });
    return sale !== null && typeof sale === 'object' && !Array.isArray(sale)
      ? stringOf(sale as Record<string, unknown>, 'commodity')
      : undefined;
  };
  const commodity =
    event.type === 'TradeExecuted' || event.type === 'ExternalTradeExecuted'
      ? stringOf(payload, 'commodityName')
      : event.type === 'PortTradeSettled'
        ? stringOf(payload, 'commodity')
        : event.type === 'OnlineOrderPlaced' &&
            order !== null &&
            typeof order === 'object' &&
            !Array.isArray(order)
          ? stringOf(order as Record<string, unknown>, 'commodity')
          : event.type === 'OnlineOrderReturned' || event.type === 'OnlineDeliveryCompleted'
            ? stringOf(payload, 'commodity')
            : undefined;
  const transactions = accountingTransactions(event.payload);
  const flows = transactions.flatMap((transaction) => {
    const item = commodity ?? saleCommodity(transaction.transactionId);
    return boundaryFlowsOfTransaction(transaction, {
      at: event.occurredAt,
      ...(item === undefined ? {} : { commodity: item }),
    });
  });
  // Passive time records upkeep as a map, not as a transaction (the reducer charges it directly).
  // New settlements also carry merged upkeep transactions for the ledger and observer; only the
  // remainder not already covered by those entries is reconstructed from the map, so old archives
  // keep their historical flows and new settlements never count upkeep twice.
  if (event.type === 'ResidentTimeSettled') {
    const carriedUpkeep = new Map<string, number>();
    for (const transaction of transactions) {
      if (
        transaction.reason !== 'residential-upkeep' &&
        transaction.reason !== 'household-cost-share'
      )
        continue;
      for (const entry of transaction.entries) {
        if (
          entry.account.sector !== 'agent' ||
          !entry.account.accountId.startsWith('agent:') ||
          entry.amount >= 0
        )
          continue;
        const id = entry.account.accountId.slice('agent:'.length);
        carriedUpkeep.set(id, (carriedUpkeep.get(id) ?? 0) + -entry.amount);
      }
    }
    const upkeep = payload.upkeep;
    if (upkeep !== null && typeof upkeep === 'object' && !Array.isArray(upkeep))
      for (const [agentId, amount] of Object.entries(upkeep as Record<string, unknown>))
        if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
          const uncovered = amount - (carriedUpkeep.get(agentId) ?? 0);
          if (uncovered <= EPSILON) continue;
          flows.push(
            boundaryFlowOfAmount({
              at: event.occurredAt,
              transactionId: `${event.id}:upkeep:${agentId}`,
              reason: 'residential-upkeep',
              direction: 'out',
              category: 'services',
              amount: uncovered,
              accountId: 'external:housing-maintenance',
              sector: 'external',
            }),
          );
        }
  }
  // passers-by-v1: outside travellers and seasonal visitors buy meals or lodging at town counters.
  if (event.type === 'PassersByServed' && Array.isArray(payload.servings)) {
    for (let i = 0; i < payload.servings.length; i += 1) {
      const serving = payload.servings[i] as Record<string, unknown> | undefined;
      if (
        !serving ||
        typeof serving.amount !== 'number' ||
        !Number.isFinite(serving.amount) ||
        serving.amount <= 0
      )
        continue;
      const item = typeof serving.commodity === 'string' ? serving.commodity : undefined;
      flows.push(
        boundaryFlowOfAmount({
          at: event.occurredAt,
          transactionId: `${event.id}:serving:${i}`,
          reason: 'passers-by-purchase',
          direction: 'in',
          category: 'services',
          amount: serving.amount,
          accountId: 'external:passers-by',
          sector: 'external',
          ...(item === undefined ? {} : { commodity: item }),
        }),
      );
    }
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
