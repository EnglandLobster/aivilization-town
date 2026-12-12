import type { AccountingTransaction } from './accounting';
/**
 * v2: no lifetime count of funding receipts (receipts are history, not capacity); the per-collective
 * account cap counts accounts that are not closed.
 */
export const COMMON_ACCOUNTS_POLICY = {
  version: 'resident-common-accounts-v2',
  maxAccountsPerCollective: 20,
  maxBalance: 100_000_000_000,
  maxTransfer: 100_000_000,
  maxNoteChars: 2000,
} as const;
export type CommonAccountsPolicy = { readonly version: 'resident-common-accounts-v2' } & {
  readonly [K in Exclude<keyof typeof COMMON_ACCOUNTS_POLICY, 'version'>]: number;
};
export type CommonAccount = {
  readonly id: string;
  readonly collectiveId: string;
  readonly title: string;
  readonly balance: number;
  readonly revision: number;
  readonly controlVersion: number;
  readonly status: 'open' | 'settling' | 'closed';
  readonly createdBy: string;
  readonly at: number;
};
export type CommonAccountRecipient = {
  readonly sector: 'agent' | 'collective' | 'enterprise' | 'treasury';
  readonly id: string;
};
/** Issued by an internal exact decision port, never accepted as resident CLI arguments. */
export type CommonAccountAuthority = {
  readonly collectiveId: string;
  readonly decisionId: string;
  readonly decisionRevision: number;
  readonly charterVersion: number;
};
export type CommonAccountReceipt = {
  readonly id: string;
  readonly actorId: string;
  readonly accountIds: readonly string[];
  readonly accountRevisions: Readonly<Record<string, number>>;
  readonly at: number;
  /** receive: money from outside the collective by an exact external decision (a public payment). */
  readonly operation: 'open' | 'contribute' | 'transfer' | 'beginSettlement' | 'close' | 'receive';
  readonly note: string;
  readonly authority?: CommonAccountAuthority;
  readonly transaction?: AccountingTransaction;
};
export type CommonAccountsState = {
  readonly policy: CommonAccountsPolicy;
  readonly accounts: Readonly<Record<string, CommonAccount>>;
  readonly receipts: Readonly<Record<string, CommonAccountReceipt>>;
};
export type CommonAccountEvent =
  | { readonly type: 'CommonAccountsEnabled'; readonly policy: CommonAccountsPolicy }
  | { readonly type: 'CommonAccountChanged'; readonly account: CommonAccount }
  | { readonly type: 'CommonAccountReceiptRecorded'; readonly receipt: CommonAccountReceipt };
export type CommonAccountResourceOperation =
  | {
      readonly type: 'transfer';
      readonly id: string;
      readonly controlVersion: number;
      readonly recipient: CommonAccountRecipient;
      readonly amount: number;
      readonly note: string;
    }
  | {
      readonly type: 'beginSettlement' | 'close';
      readonly id: string;
      readonly controlVersion: number;
    };
export type CommonAccountCommand =
  | {
      readonly type: 'open';
      readonly id: string;
      readonly collectiveId: string;
      readonly title: string;
    }
  | {
      readonly type: 'contribute';
      readonly id: string;
      readonly expectedRevision: number;
      readonly amount: number;
      readonly note: string;
    }
  | (CommonAccountResourceOperation & { readonly authority: CommonAccountAuthority });
export type CommonAccountPorts = {
  readonly reservedIncoming?: (accountId: string) => number;
  readonly isMember: (collectiveId: string, actorId: string) => boolean;
  readonly residentBalance: (id: string) => number | undefined;
  readonly recipientBalance: (recipient: CommonAccountRecipient) => number | undefined;
  readonly unresolvedObligations: (accountId: string) => boolean;
};
export type CommonAccountDecision =
  | {
      readonly accepted: true;
      readonly events: readonly CommonAccountEvent[];
      readonly transactions: readonly AccountingTransaction[];
    }
  | { readonly accepted: false; readonly reason: string };
export const commonAccountId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9_:-]{0,95}$/.test(v) &&
  !Object.hasOwn(Object.prototype, v);
export function assertCommonAccountsPolicy(p: CommonAccountsPolicy) {
  if (
    p.version !== 'resident-common-accounts-v2' ||
    Object.keys(COMMON_ACCOUNTS_POLICY).some(
      (k) =>
        k !== 'version' &&
        (!Number.isFinite(p[k as keyof CommonAccountsPolicy]) ||
          Number(p[k as keyof CommonAccountsPolicy]) <= 0),
    ) ||
    !Number.isSafeInteger(p.maxAccountsPerCollective) ||
    !Number.isSafeInteger(p.maxNoteChars) ||
    p.maxTransfer > p.maxBalance
  )
    throw new Error('invalid-common-accounts-policy');
}
export function emptyCommonAccountsState(
  policy: CommonAccountsPolicy = COMMON_ACCOUNTS_POLICY,
): CommonAccountsState {
  assertCommonAccountsPolicy(policy);
  return { policy, accounts: {}, receipts: {} };
}
export function commonAccountsBalance(s: CommonAccountsState | undefined): number {
  return Object.values(s?.accounts ?? {}).reduce((sum, a) => sum + a.balance, 0);
}
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, names: readonly string[]) =>
  Object.keys(v).length === names.length && names.every((n) => Object.hasOwn(v, n));
/** Closed schema shared by publication preflight and actual execution. */
export function parseCommonAccountOperation(
  capability: string,
  resourceId: string,
  value: unknown,
  p: CommonAccountsPolicy,
): CommonAccountResourceOperation | undefined {
  if (
    !commonAccountId(resourceId) ||
    !object(value) ||
    !Number.isSafeInteger(value.controlVersion) ||
    Number(value.controlVersion) < 1
  )
    return undefined;
  if (
    (capability === 'funds.beginSettlement' || capability === 'funds.close') &&
    keys(value, ['controlVersion'])
  )
    return {
      type: capability === 'funds.close' ? 'close' : 'beginSettlement',
      id: resourceId,
      controlVersion: Number(value.controlVersion),
    };
  if (
    capability !== 'funds.transfer' ||
    !keys(value, ['controlVersion', 'recipient', 'amount', 'note']) ||
    !object(value.recipient) ||
    !keys(value.recipient, ['sector', 'id'])
  )
    return undefined;
  const recipient = value.recipient;
  if (
    typeof recipient.sector !== 'string' ||
    !['agent', 'collective', 'enterprise', 'treasury'].includes(recipient.sector) ||
    !commonAccountId(recipient.id) ||
    typeof value.amount !== 'number' ||
    !Number.isFinite(value.amount) ||
    value.amount <= 0 ||
    value.amount > p.maxTransfer ||
    typeof value.note !== 'string' ||
    value.note.length > p.maxNoteChars
  )
    return undefined;
  if (recipient.sector === 'treasury' && recipient.id !== 'public-treasury') return undefined;
  return {
    type: 'transfer',
    id: resourceId,
    controlVersion: Number(value.controlVersion),
    recipient: { sector: recipient.sector as CommonAccountRecipient['sector'], id: recipient.id },
    amount: value.amount,
    note: value.note,
  };
}
