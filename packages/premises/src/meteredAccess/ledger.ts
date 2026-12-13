/**
 * `metered-access-v1` ledger (RFC W2b §4 D13).
 *
 * A controller may switch a parcel from open access to metered access. A licence names a quota,
 * fee and deposit; the deposit carries its own adjudication terms. Over-quota harvest stays
 * physically possible and is measured; the ledger records only the facts and never counts
 * violations, labels conduct or imposes a sanction. The adjudicator decides inside each deposit's
 * consent cap, following `escrow-adjudicator-v1`.
 */
import {
  assertMeteredAccessLicense,
  assertMeteredAccessMeasurement,
  assertMeteredAccessTerms,
  type CommonsAccessMode,
  type CommonsAccessRule,
  type MeteredAccessLicense,
  type MeteredAccessMeasurement,
  type MeteredAccessTerms,
} from '../meteredAccess';

export type MeteredAccessLedger = {
  readonly licenses: Readonly<Record<string, MeteredAccessLicense>>;
  /** Measurements are facts in issue order; nothing derives a count or a penalty from them. */
  readonly measurements: Readonly<Record<string, readonly MeteredAccessMeasurement[]>>;
};

export const EMPTY_METERED_ACCESS_LEDGER: MeteredAccessLedger = { licenses: {}, measurements: {} };

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Issue one licence; its fee and deposit are transfers and never a mint. */
export function licenseMeteredAccess(input: {
  readonly ledger: MeteredAccessLedger;
  readonly license: MeteredAccessLicense;
  readonly terms: MeteredAccessTerms;
}): MeteredAccessLedger {
  assertMeteredAccessTerms(input.terms);
  assertMeteredAccessLicense(input.license);
  if (input.ledger.licenses[input.license.licenseId] !== undefined)
    throw new Error('duplicate-metered-access-license');
  if (input.license.quota > input.terms.defaultQuota * 1_000)
    throw new Error('metered-access-quota-too-large');
  return {
    ...input.ledger,
    licenses: { ...input.ledger.licenses, [input.license.licenseId]: input.license },
  };
}

export function applyMeteredAccessLicensed(
  ledger: MeteredAccessLedger,
  license: MeteredAccessLicense,
): MeteredAccessLedger {
  if (ledger.licenses[license.licenseId] !== undefined) return ledger;
  return { ...ledger, licenses: { ...ledger.licenses, [license.licenseId]: license } };
}

/**
 * Record one measurement. The measurement is physically possible even above the quota; the ledger
 * says whether it exceeds the quota and nothing more. No counter, no breach flag, no sanction.
 */
export function measureMeteredAccess(input: {
  readonly ledger: MeteredAccessLedger;
  readonly measurement: MeteredAccessMeasurement;
}): {
  readonly ledger: MeteredAccessLedger;
  readonly measurement: MeteredAccessMeasurement;
  readonly overQuota: boolean;
} {
  const license = input.ledger.licenses[input.measurement.licenseId];
  if (license === undefined) throw new Error('unknown-metered-access-license');
  if (!isTime(input.measurement.at)) throw new Error('invalid-metered-access-time');
  if (input.measurement.at < license.from || input.measurement.at > license.to)
    throw new Error('measurement-outside-license-period');
  assertMeteredAccessMeasurement(input.measurement);
  const previous = input.ledger.measurements[input.measurement.licenseId] ?? [];
  if (
    previous.some(
      (entry) =>
        entry.at === input.measurement.at &&
        entry.measuredQuantity === input.measurement.measuredQuantity,
    )
  )
    throw new Error('duplicate-metered-access-measurement');
  const measuredSoFar = previous.reduce((sum, entry) => sum + entry.measuredQuantity, 0);
  const overQuota = measuredSoFar + input.measurement.measuredQuantity > license.quota;
  return {
    ledger: {
      ...input.ledger,
      measurements: {
        ...input.ledger.measurements,
        [input.measurement.licenseId]: [...previous, input.measurement],
      },
    },
    measurement: input.measurement,
    overQuota,
  };
}

export function applyMeteredAccessMeasured(
  ledger: MeteredAccessLedger,
  measurement: MeteredAccessMeasurement,
): MeteredAccessLedger {
  const previous = ledger.measurements[measurement.licenseId] ?? [];
  if (
    previous.some(
      (entry) =>
        entry.at === measurement.at && entry.measuredQuantity === measurement.measuredQuantity,
    )
  )
    return ledger;
  return {
    ...ledger,
    measurements: {
      ...ledger.measurements,
      [measurement.licenseId]: [...previous, measurement],
    },
  };
}

/**
 * The measurement total a controller may see. It is a fold over committed facts for display only:
 * it is not a violation count and no code path turns it into a sanction.
 */
export function measuredQuantity(ledger: MeteredAccessLedger, licenseId: string): number {
  return (ledger.measurements[licenseId] ?? []).reduce(
    (sum, entry) => sum + entry.measuredQuantity,
    0,
  );
}

export type EffectiveCommonsAccessRule = {
  readonly mode: CommonsAccessMode;
  readonly quota: number;
  readonly fee: number;
  readonly deposit: number;
  readonly periodDays: number;
  readonly enacted: boolean;
};

/** Resolve the effective rule for a commons parcel: the town's enacted rule, else definition defaults. */
export function resolveCommonsAccessRule(
  terms: MeteredAccessTerms | undefined,
  rules: Readonly<Record<string, CommonsAccessRule>> | undefined,
  parcelId: string,
): EffectiveCommonsAccessRule {
  const enacted = rules?.[parcelId];
  if (enacted !== undefined)
    return {
      mode: enacted.mode,
      quota: enacted.quota,
      fee: enacted.fee,
      deposit: enacted.deposit,
      periodDays: enacted.periodDays,
      enacted: true,
    };
  return {
    mode: terms?.defaultMode ?? 'metered',
    quota: terms?.defaultQuota ?? 30,
    fee: terms?.defaultFee ?? 0,
    deposit: terms?.defaultDeposit ?? 0,
    periodDays: terms?.measurementPeriodDays ?? 30,
    enacted: false,
  };
}
