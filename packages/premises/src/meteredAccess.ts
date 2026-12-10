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
export type MeteredAccessVersion = typeof METERED_ACCESS_VERSION;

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

export type MeteredAccessTerms = {
  readonly version: typeof METERED_ACCESS_VERSION;
  readonly defaultQuota: number;
  readonly defaultDeposit: number;
  readonly measurementPeriodDays: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-metered-access-license:<detail>`. */
export function assertMeteredAccessLicense(license: MeteredAccessLicense): void {
  if (!isRecord(license)) throw new Error('invalid-metered-access-license:shape');
  if (license.version !== METERED_ACCESS_VERSION)
    throw new Error('invalid-metered-access-license:version');
  for (const [field, value] of [
    ['license', license.licenseId],
    ['parcel', license.parcelId],
    ['holder', license.holderId],
    ['adjudication-terms', license.adjudicationTermsId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-metered-access-license:${field}`);
  if (!isAmount(license.quota) || license.quota <= 0)
    throw new Error('invalid-metered-access-license:quota');
  if (!isAmount(license.fee)) throw new Error('invalid-metered-access-license:fee');
  if (!isAmount(license.deposit)) throw new Error('invalid-metered-access-license:deposit');
  if (!isTime(license.from)) throw new Error('invalid-metered-access-license:from');
  if (!isTime(license.to) || license.to <= license.from)
    throw new Error('invalid-metered-access-license:to');
}

/** Throws `invalid-metered-access-measurement:<detail>`. */
export function assertMeteredAccessMeasurement(measurement: MeteredAccessMeasurement): void {
  if (!isRecord(measurement)) throw new Error('invalid-metered-access-measurement:shape');
  if (measurement.version !== METERED_ACCESS_VERSION)
    throw new Error('invalid-metered-access-measurement:version');
  if (!isName(measurement.licenseId)) throw new Error('invalid-metered-access-measurement:license');
  if (!isAmount(measurement.measuredQuantity) || measurement.measuredQuantity < 0)
    throw new Error('invalid-metered-access-measurement:quantity');
  if (!isTime(measurement.at)) throw new Error('invalid-metered-access-measurement:at');
}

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
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
