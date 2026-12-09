/**
 * `environment-field-v1` contract (W2a.1): a place-level field (pollution, noise, waste pile).
 *
 * A field is computed only from committed byproducts and stocks, is bounded, decays by a first-order
 * law and does not diffuse in W2a (RFC §4 D12). Exposure is the time a body activity stage spends at
 * a place times its reading, through a bounded dose-response. The reading is a public fact, not a
 * score.
 *
 * Shape only. The settlement cadence, the exposure handler and the field projection arrive with
 * Track U (fields) and the W2b risk work.
 */

export const ENVIRONMENT_FIELD_VERSION = 'environment-field-v1' as const;
export type EnvironmentFieldVersion = typeof ENVIRONMENT_FIELD_VERSION;

/** The field kinds W2a names. A new kind is a contract version. */
export const ENVIRONMENT_FIELD_KINDS = ['pollution', 'noise', 'waste-pile'] as const;
export type EnvironmentFieldKind = (typeof ENVIRONMENT_FIELD_KINDS)[number];

/** One reading at one place: a magnitude, a cap and the decay rate. */
export type EnvironmentFieldReading = {
  readonly locationId: string;
  readonly kind: EnvironmentFieldKind;
  readonly reading: number;
  readonly ceiling: number;
  /** First-order decay per day; W2a never diffuses across places. */
  readonly decayPerDay: number;
  readonly at: number;
};

/** A bounded dose-response from a field reading to a health or sleep effect. */
export type EnvironmentDoseResponse = {
  readonly fieldKind: EnvironmentFieldKind;
  readonly threshold: number;
  readonly maxEffect: number;
  /** W2a fields do not spread; the flag makes the contract explicit. */
  readonly diffusion: 'none';
};

/** The definition's field and exposure terms. */
export type EnvironmentFieldTerms = {
  readonly version: EnvironmentFieldVersion;
  readonly doseResponses: readonly EnvironmentDoseResponse[];
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** True when `value` is a frozen field kind. */
export function isEnvironmentFieldKind(value: unknown): value is EnvironmentFieldKind {
  return (ENVIRONMENT_FIELD_KINDS as readonly unknown[]).includes(value);
}

/** Throws `invalid-environment-field:<detail>`. */
export function assertEnvironmentFieldReading(reading: EnvironmentFieldReading): void {
  if (!isRecord(reading)) throw new Error('invalid-environment-field:shape');
  if (!isName(reading.locationId)) throw new Error('invalid-environment-field:location');
  if (!isEnvironmentFieldKind(reading.kind)) throw new Error('invalid-environment-field:kind');
  if (!isNonNegative(reading.reading)) throw new Error('invalid-environment-field:reading');
  if (!isNonNegative(reading.ceiling) || reading.ceiling === 0)
    throw new Error('invalid-environment-field:ceiling');
  if (reading.reading > reading.ceiling) throw new Error('invalid-environment-field:above-ceiling');
  if (!isNonNegative(reading.decayPerDay) || reading.decayPerDay > 1)
    throw new Error('invalid-environment-field:decay');
  if (!Number.isSafeInteger(reading.at) || reading.at < 0)
    throw new Error('invalid-environment-field:at');
}

/** Throws `invalid-environment-field-terms:<detail>`. */
export function assertEnvironmentFieldTerms(terms: EnvironmentFieldTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-environment-field-terms:shape');
  if (terms.version !== ENVIRONMENT_FIELD_VERSION)
    throw new Error(`invalid-environment-field-terms:version:${String(terms.version)}`);
  if (!isArrayOf(terms.doseResponses) || terms.doseResponses.length === 0)
    throw new Error('invalid-environment-field-terms:dose-responses');
  const kinds = new Set<string>();
  for (const response of terms.doseResponses) {
    if (!isRecord(response)) throw new Error('invalid-environment-field-terms:response');
    if (!isEnvironmentFieldKind(response.fieldKind))
      throw new Error('invalid-environment-field-terms:field-kind');
    if (kinds.has(response.fieldKind))
      throw new Error(`invalid-environment-field-terms:duplicate:${response.fieldKind}`);
    kinds.add(response.fieldKind);
    if (!isNonNegative(response.threshold))
      throw new Error('invalid-environment-field-terms:threshold');
    if (!isNonNegative(response.maxEffect) || response.maxEffect > 1)
      throw new Error('invalid-environment-field-terms:max-effect');
    if (response.diffusion !== 'none') throw new Error('invalid-environment-field-terms:diffusion');
  }
}
