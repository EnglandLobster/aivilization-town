/**
 * `metered-access-v1`: licences and measurement over a parcel's natural stock (RFC W2b §4 D13).
 *
 * A controller may switch a parcel from open access to metered access. A licence names a quota, a
 * fee and a deposit; the deposit carries its own adjudication terms. Over-quota harvest stays
 * physically possible, is measured and is visible to the controller: the code never labels it a
 * violation, counts occurrences or imposes a sanction.
 *
 * Types, version constants and structural validators only.
 */

export const METERED_ACCESS_VERSION = 'metered-access-v1' as const;

export type MeteredAccessLicense = {
  readonly version: typeof METERED_ACCESS_VERSION;
  readonly licenseId: string;
  readonly parcelId: string;
  readonly holderId: string;
  readonly quota: number;
  readonly fee: number;
  readonly deposit: number;
  readonly adjudicationTermsId: string;
  readonly from: number;
  readonly to: number;
};

export type MeteredAccessMeasurement = {
  readonly version: typeof METERED_ACCESS_VERSION;
  readonly licenseId: string;
  readonly measuredQuantity: number;
  readonly at: number;
};

export type CommonsAccessMode = 'open' | 'metered';

export type CommonsAccessRule = {
  readonly version: typeof METERED_ACCESS_VERSION;
  readonly parcelId: string;
  readonly mode: CommonsAccessMode;
  readonly quota: number;
  readonly fee: number;
  readonly deposit: number;
  readonly periodDays: number;
  readonly setBy: string;
  readonly setAt: number;
};

export type MeteredAccessTerms = {
  readonly version: typeof METERED_ACCESS_VERSION;
  readonly defaultQuota: number;
  readonly defaultDeposit: number;
  readonly measurementPeriodDays: number;
  /** Optional default licence fee in cents (absent: 0). */
  readonly defaultFee?: number;
  /** Optional default access mode before the town sets a rule (absent: 'metered'). */
  readonly defaultMode?: CommonsAccessMode;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-metered-access-terms:<detail>`. */
export function assertMeteredAccessTerms(terms: MeteredAccessTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-metered-access-terms:shape');
  if (terms.version !== METERED_ACCESS_VERSION)
    throw new Error('invalid-metered-access-terms:version');
  if (!isAmount(terms.defaultQuota) || terms.defaultQuota <= 0)
    throw new Error('invalid-metered-access-terms:quota');
  if (!isAmount(terms.defaultDeposit)) throw new Error('invalid-metered-access-terms:deposit');
  if (!Number.isSafeInteger(terms.measurementPeriodDays) || terms.measurementPeriodDays <= 0)
    throw new Error('invalid-metered-access-terms:period');
  if (terms.defaultFee !== undefined && !isAmount(terms.defaultFee))
    throw new Error('invalid-metered-access-terms:fee');
  if (
    terms.defaultMode !== undefined &&
    terms.defaultMode !== 'open' &&
    terms.defaultMode !== 'metered'
  )
    throw new Error('invalid-metered-access-terms:mode');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
