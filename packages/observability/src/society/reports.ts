/**
 * The two W1 report shapes handed to the observer and the city app (W1.1):
 * `enterprise-pnl-v1` and `household-ledger-v1`.
 *
 * Both are deterministic folds over facts their owning aggregate already committed. The observer
 * only renders them: no score, no advice, no second ledger. A statement is visible to its owner
 * and to whoever the existing ACL authorises; the shape itself enforces the accounting convention
 * line so a rendering cannot hide it.
 */
import {
  checked,
  expectArray,
  expectNumber,
  expectRecord,
  expectString,
  optionalString,
} from './validation';

export const ENTERPRISE_PNL_VERSION = 'enterprise-pnl-v1' as const;
export const HOUSEHOLD_LEDGER_VERSION = 'household-ledger-v1' as const;

export const ENTERPRISE_PNL_CONVENTION =
  'tool wear is amortised at purchase cost; spoilage is a loss; tax is the amount recorded as paid';
export const HOUSEHOLD_LEDGER_CONVENTION =
  "the ledger folds only this household's committed entries; transfers between members are shown, not netted away";

export type EnterprisePnlAccount =
  | 'revenue'
  | 'inputCost'
  | 'wages'
  | 'rent'
  | 'interest'
  | 'tax'
  | 'toolWear'
  | 'spoilage';

export type EnterprisePnlView = {
  readonly contract: typeof ENTERPRISE_PNL_VERSION;
  readonly convention: typeof ENTERPRISE_PNL_CONVENTION;
  readonly enterpriseId: string;
  readonly from: number;
  readonly to: number;
  readonly currency: string;
  readonly revenue: number;
  readonly inputCost: readonly { readonly commodity: string; readonly amount: number }[];
  readonly wages: number;
  readonly rent: number;
  readonly interest: number;
  readonly tax: number;
  readonly toolWear: number;
  readonly spoilage: number;
  readonly net: number;
};

/** The closed set of household ledger categories. A new category is a new contract version. */
export const HOUSEHOLD_LEDGER_CATEGORIES = [
  'wages',
  'business-income',
  'remittance',
  'grant',
  'interest',
  'consumption',
  'rent',
  'tax',
  'loan-repayment',
  'transfer',
  'spoilage',
] as const;
export type HouseholdLedgerCategory = (typeof HOUSEHOLD_LEDGER_CATEGORIES)[number];

export type HouseholdLedgerLine = {
  readonly category: HouseholdLedgerCategory;
  readonly amount: number;
  /** A counterparty household or account, when the line moved between two of them. */
  readonly counterpartyId?: string;
};

export type HouseholdLedgerView = {
  readonly contract: typeof HOUSEHOLD_LEDGER_VERSION;
  readonly convention: typeof HOUSEHOLD_LEDGER_CONVENTION;
  readonly householdId: string;
  readonly from: number;
  readonly to: number;
  readonly currency: string;
  readonly income: readonly HouseholdLedgerLine[];
  readonly expense: readonly HouseholdLedgerLine[];
  readonly net: number;
};

/** Throws `invalid-contract:enterprise-pnl.<detail>`. */
export function parseEnterprisePnlView(value: unknown): EnterprisePnlView {
  const record = expectRecord(value, 'enterprise-pnl');
  if (record.contract !== ENTERPRISE_PNL_VERSION)
    throw new Error(`invalid-contract:enterprise-pnl.contract:expected-${ENTERPRISE_PNL_VERSION}`);
  if (record.convention !== ENTERPRISE_PNL_CONVENTION)
    throw new Error('invalid-contract:enterprise-pnl.convention');
  expectString(record, 'enterpriseId', 'enterprise-pnl', { nonEmpty: true });
  const from = expectNumber(record, 'from', 'enterprise-pnl', { integer: true, minimum: 0 });
  const to = expectNumber(record, 'to', 'enterprise-pnl', { integer: true, minimum: 0 });
  if (to < from) throw new Error('invalid-contract:enterprise-pnl.period');
  expectString(record, 'currency', 'enterprise-pnl', { nonEmpty: true });
  expectNumber(record, 'revenue', 'enterprise-pnl', { minimum: 0 });
  expectArray(record, 'inputCost', 'enterprise-pnl', (entry, path) => {
    const line = expectRecord(entry, path);
    expectString(line, 'commodity', path, { nonEmpty: true });
    expectNumber(line, 'amount', path, { minimum: 0 });
    return checked<{ commodity: string; amount: number }>(line);
  });
  for (const account of [
    'wages',
    'rent',
    'interest',
    'tax',
    'toolWear',
    'spoilage',
    'net',
  ] as const)
    expectNumber(record, account, 'enterprise-pnl', account === 'net' ? {} : { minimum: 0 });
  return checked<EnterprisePnlView>(record);
}

/** Throws `invalid-contract:household-ledger.<detail>`. */
export function parseHouseholdLedgerView(value: unknown): HouseholdLedgerView {
  const record = expectRecord(value, 'household-ledger');
  if (record.contract !== HOUSEHOLD_LEDGER_VERSION)
    throw new Error(
      `invalid-contract:household-ledger.contract:expected-${HOUSEHOLD_LEDGER_VERSION}`,
    );
  if (record.convention !== HOUSEHOLD_LEDGER_CONVENTION)
    throw new Error('invalid-contract:household-ledger.convention');
  expectString(record, 'householdId', 'household-ledger', { nonEmpty: true });
  const from = expectNumber(record, 'from', 'household-ledger', { integer: true, minimum: 0 });
  const to = expectNumber(record, 'to', 'household-ledger', { integer: true, minimum: 0 });
  if (to < from) throw new Error('invalid-contract:household-ledger.period');
  expectString(record, 'currency', 'household-ledger', { nonEmpty: true });
  const lines = (key: 'income' | 'expense') =>
    expectArray(record, key, 'household-ledger', (entry, path) => {
      const line = expectRecord(entry, path);
      const category = expectString(line, 'category', path, { nonEmpty: true });
      if (!(HOUSEHOLD_LEDGER_CATEGORIES as readonly string[]).includes(category))
        throw new Error(`invalid-contract:${path}.category:unknown:${category}`);
      expectNumber(line, 'amount', path, { minimum: 0 });
      optionalString(line, 'counterpartyId', path, { nonEmpty: true });
      return checked<HouseholdLedgerLine>(line);
    });
  lines('income');
  lines('expense');
  expectNumber(record, 'net', 'household-ledger', {});
  return checked<HouseholdLedgerView>(record);
}
