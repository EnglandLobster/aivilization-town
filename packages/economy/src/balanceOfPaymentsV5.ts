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
