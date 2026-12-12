/**
 * `balance-of-payments-v5`: a counterparty on every boundary flow (W5 Wave 0, RFC W5 §5). Types
 * only; block Ⅰ fills the classification.
 *
 * v2–v4 stay untouched. v5 adds `counterparty: 'world' | 'town:<id>'`: inter-town prices, refunds
 * and settlements are `goods` with a town; trunk freight and fares are `services` with `world`;
 * travel cash is a `transfers` flow with a town. Gate: nothing unclassified.
 */

export const BALANCE_OF_PAYMENTS_V5_VERSION = 'balance-of-payments-v5' as const;

export type BopV5Counterparty = 'world' | `town:${string}`;

export const BOP_V5_ACCOUNTS = ['goods', 'services', 'transfers', 'financial'] as const;
export type BopV5Account = (typeof BOP_V5_ACCOUNTS)[number];

export type BopV5Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V5_VERSION;
  readonly account: BopV5Account;
  readonly counterparty: BopV5Counterparty;
  readonly direction: 'inflow' | 'outflow';
  readonly amountCents: number;
  readonly at: number;
  /** The committed fact the flow reads from. */
  readonly sourceEventType: string;
};

// --- block Ⅰ: classification of the inter-town trade facts ----------------------------------

/** A committed fact as the classifier reads it (structural: economy does not know world events). */
export type BopV5Fact = {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

const BOP_V5_TRADE_MONEY_TYPES: ReadonlySet<string> = new Set([
  'InterTownContractAccepted',
  'InterTownEscrowRefunded',
  'InterTownSettlementReceived',
  'InterTownShipmentDispatched',
]);

const amountOf = (payload: Readonly<Record<string, unknown>>, field: string): number => {
  const value = payload[field];
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new Error(`bop-v5:amount:${field}`);
  return value as number;
};
const townOf = (value: unknown): `town:${string}` => {
  if (typeof value !== 'string' || value.length === 0) throw new Error('bop-v5:counterparty');
  return `town:${value}`;
};

/**
 * The boundary flows one inter-town trade fact carries for the town that committed it: prices,
 * refunds and settlements are `goods` with the other town; trunk freight is `services` with
 * `world`. A fact that moves no money across the town's boundary yields nothing; a money fact this
 * classifier cannot place throws (the gate is zero unclassified).
 */
export function interTownTradeBopV5Flows(fact: BopV5Fact, at: number): BopV5Flow[] {
  if (!BOP_V5_TRADE_MONEY_TYPES.has(fact.type)) return [];
  const p = fact.payload;
  const flow = (
    account: BopV5Account,
    counterparty: BopV5Counterparty,
    direction: BopV5Flow['direction'],
    amountCents: number,
  ): BopV5Flow => ({
    version: BALANCE_OF_PAYMENTS_V5_VERSION,
    account,
    counterparty,
    direction,
    amountCents,
    at,
    sourceEventType: fact.type,
  });
  switch (fact.type) {
    case 'InterTownContractAccepted': {
      if (p['side'] !== 'buyer') return [];
      const contract = p['contract'] as Readonly<Record<string, unknown>>;
      return [
        flow('goods', townOf(contract['sellerTown']), 'outflow', amountOf(contract, 'escrowCents')),
      ];
    }
    case 'InterTownEscrowRefunded':
      return [flow('goods', townOf(p['counterpartyTown']), 'inflow', amountOf(p, 'amountCents'))];
    case 'InterTownSettlementReceived':
      return [flow('goods', townOf(p['counterpartyTown']), 'inflow', amountOf(p, 'amountCents'))];
    case 'InterTownShipmentDispatched':
      return [flow('services', 'world', 'outflow', amountOf(p, 'freightCents'))];
    default:
      throw new Error(`bop-v5:unclassified:${fact.type}`);
  }
}

/** Net inflow in cents by counterparty over a list of flows (positive: money came in). */
export function bopV5NetByCounterparty(
  flows: readonly BopV5Flow[],
): Readonly<Record<BopV5Counterparty, number>> {
  const net: Record<string, number> = {};
  for (const flow of flows)
    net[flow.counterparty] =
      (net[flow.counterparty] ?? 0) +
      (flow.direction === 'inflow' ? flow.amountCents : -flow.amountCents);
  return net as Record<BopV5Counterparty, number>;
}
