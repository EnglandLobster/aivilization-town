/**
 * `court-custody-v1` on the economy side, and the external public-debt rate law (RFC W3 §4 D4, D7).
 *
 * A custody account is a domestic circulating account: its balance counts in the money supply and
 * money only moves in and out as balanced domestic transfers. The v2b "leaves circulation and
 * returns at enforcement" fact pair is not rewritten on write; the v5 read side reclassifies it as
 * domestic custody so the observer and BoP reconciliations close inside the window.
 *
 * Outside subscribers buy public debt at a rate the port quotes from the definition's law: a base
 * plus a spread that rises with the publicly committed debt ratio and default facts. Principal and
 * interest cross the boundary through the financial account.
 *
 * Wave 0 freezes the readings, the law and structural validators only.
 */

export const CUSTODY_MONEY_VERSION = 'court-custody-v1' as const;
export type CustodyMoneyVersion = typeof CUSTODY_MONEY_VERSION;

/** A custody account's balance as it enters the money supply. */
export type CustodyMoneyReading = {
  readonly version: typeof CUSTODY_MONEY_VERSION;
  readonly custodyId: string;
  readonly balance: number;
  readonly inMoneySupply: true;
};

/** A v2b "out of circulation" fact pair, reclassified only on the v5 read side. */
export type CustodyReclassification = {
  readonly version: typeof CUSTODY_MONEY_VERSION;
  readonly outOfCirculationFactId: string;
  readonly returnFactId?: string;
  readonly custodyId: string;
  readonly amount: number;
  /** The write side is never rewritten; only the reader moves the pair into custody. */
  readonly readSideOnly: true;
};

export const EXTERNAL_DEBT_RATE_VERSION = 'public-debt-v1' as const;
export type ExternalDebtRateVersion = typeof EXTERNAL_DEBT_RATE_VERSION;

/** The definition's outside-subscription rate law. */
export type ExternalDebtRateLaw = {
  readonly version: typeof EXTERNAL_DEBT_RATE_VERSION;
  readonly baseRateBps: number;
  /** Added per full unit of publicly committed debt ratio (outstanding / trailing revenue). */
  readonly spreadPerDebtRatioBps: number;
  /** Added while a default fact is current. */
  readonly defaultSpreadBps: number;
  readonly maximumRateBps: number;
};

/** The quote shape the port returns; the principal still moves as a boundary flow. */
export type ExternalDebtQuote = {
  readonly version: typeof EXTERNAL_DEBT_RATE_VERSION;
  readonly rateBps: number;
  readonly debtRatio: number;
  readonly defaulted: boolean;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-custody-money-reading:<detail>`. */
export function assertCustodyMoneyReading(reading: CustodyMoneyReading): void {
  if (!isRecord(reading)) throw new Error('invalid-custody-money-reading:shape');
  if (reading.version !== CUSTODY_MONEY_VERSION)
    throw new Error('invalid-custody-money-reading:version');
  if (!isName(reading.custodyId)) throw new Error('invalid-custody-money-reading:id');
  if (!isAmount(reading.balance)) throw new Error('invalid-custody-money-reading:balance');
  if (reading.inMoneySupply !== true) throw new Error('invalid-custody-money-reading:circulation');
}

/** Throws `invalid-custody-reclassification:<detail>`. */
export function assertCustodyReclassification(entry: CustodyReclassification): void {
  if (!isRecord(entry)) throw new Error('invalid-custody-reclassification:shape');
  if (entry.version !== CUSTODY_MONEY_VERSION)
    throw new Error('invalid-custody-reclassification:version');
  if (!isName(entry.outOfCirculationFactId) || !isName(entry.custodyId))
    throw new Error('invalid-custody-reclassification:identity');
  if (entry.returnFactId !== undefined && !isName(entry.returnFactId))
    throw new Error('invalid-custody-reclassification:return');
  if (!isAmount(entry.amount)) throw new Error('invalid-custody-reclassification:amount');
  if (entry.readSideOnly !== true) throw new Error('invalid-custody-reclassification:read-side');
}

/** Throws `invalid-external-debt-rate-law:<detail>`. */
export function assertExternalDebtRateLaw(law: ExternalDebtRateLaw): void {
  if (!isRecord(law)) throw new Error('invalid-external-debt-rate-law:shape');
  if (law.version !== EXTERNAL_DEBT_RATE_VERSION)
    throw new Error('invalid-external-debt-rate-law:version');
  for (const field of ['baseRateBps', 'spreadPerDebtRatioBps', 'defaultSpreadBps'] as const)
    if (!isBps(law[field])) throw new Error(`invalid-external-debt-rate-law:${field}`);
  if (!isBps(law.maximumRateBps) || law.maximumRateBps <= law.baseRateBps)
    throw new Error('invalid-external-debt-rate-law:maximum');
}
