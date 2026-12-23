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

export function applyMeteredAccessLicensed(
  ledger: MeteredAccessLedger,
  license: MeteredAccessLicense,
): MeteredAccessLedger {
  if (ledger.licenses[license.licenseId] !== undefined) return ledger;
  return { ...ledger, licenses: { ...ledger.licenses, [license.licenseId]: license } };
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
