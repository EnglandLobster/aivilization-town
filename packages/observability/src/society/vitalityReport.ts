/**
 * `vitality-v1`: the report shape for the fourteen vitality signs, and for a cross-seed comparison.
 *
 * A vitality report is a pure fold over a town's committed facts plus its operations metadata. It
 * is content-addressed, so two runs that report the same numbers produce the same digest, and it
 * always says where it came from: the source revision, the town definition and its digest, the
 * model and driver, and the window it covers.
 *
 * Two honesty rules are part of the shape:
 *
 * - **No value is not zero.** An indicator whose window has too little data says
 *   `insufficient-data` with a reason (and, where useful, the observed count against the minimum);
 *   it never reports 0, because a short window reading 0 looks like a dead town.
 * - **Evidence never upgrades.** `script`, `static`, `live-run` and `none` are separate grades; a
 *   scripted town's numbers are never labelled as a live run.
 *
 * `cross-seed-divergence` is the fourteenth sign and only exists in a comparison: in a single-town
 * report it is `not-applicable` with that reason.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  checked,
  expectArray,
  expectEnum,
  expectNumber,
  expectRecord,
  expectString,
  optionalNumber,
  optionalString,
} from './validation';

export const VITALITY_REPORT_VERSION = 'vitality-v1' as const;
export type VitalityReportVersion = typeof VITALITY_REPORT_VERSION;

/** The fourteen signs, in their canonical reporting order. */
export const VITALITY_INDICATOR_IDS = [
  'resident-driven-share',
  'intra-town-trade-share',
  'public-employment-share',
  'enterprise-birth-death-rate',
  'household-money-velocity-and-idle-share',
  'same-good-price-dispersion',
  'import-substitution',
  'in-person-versus-direct-message',
  'place-footfall-concentration',
  'attested-reviews-and-repeat-customers',
  'political-competition',
  'inequality-and-mobility',
  'cross-seed-divergence',
  'brain-cost',
] as const;
export type VitalityIndicatorId = (typeof VITALITY_INDICATOR_IDS)[number];

/** How a number was produced; a script never becomes a live run by being copied into a report. */
export const VITALITY_EVIDENCE_GRADES = ['script', 'static', 'live-run', 'none'] as const;
export type VitalityEvidenceGrade = (typeof VITALITY_EVIDENCE_GRADES)[number];

export const VITALITY_MEASUREMENT_STATUSES = [
  'measured',
  'insufficient-data',
  'not-applicable',
] as const;
export type VitalityMeasurementStatus = (typeof VITALITY_MEASUREMENT_STATUSES)[number];

/** One number that makes up a measured indicator (a numerator, a share, a count). */
export type VitalityComponent = {
  readonly id: string;
  readonly value: number;
  readonly unit?: string;
  readonly label?: string;
};

export type VitalityMeasurement =
  | {
      readonly status: 'measured';
      readonly value: number;
      readonly components?: readonly VitalityComponent[];
      readonly byCategory?: readonly {
        readonly category: string;
        readonly value: number;
      }[];
    }
  | {
      readonly status: 'insufficient-data';
      /** Why the window cannot answer this indicator; never empty. */
      readonly reason: string;
      readonly observed?: number;
      readonly minimum?: number;
    }
  | {
      readonly status: 'not-applicable';
      readonly reason: string;
    };

export type VitalityIndicator = {
  readonly id: VitalityIndicatorId;
  readonly evidence: VitalityEvidenceGrade;
  readonly window: { readonly from: number; readonly to: number };
  readonly measurement: VitalityMeasurement;
};

/** Where a single-town report came from. */
export type VitalitySource = {
  readonly townId: string;
  readonly seed: string;
  readonly manifestDigest: string;
  readonly definitionId?: string;
  readonly definitionDigest?: string;
  /** The commit (or build) that produced the report; a report without one is not reproducible. */
  readonly sourceRevision?: string;
  readonly simulationTime: number;
  readonly residentDays: number;
  readonly driver?: string;
  readonly model?: string;
};

export type VitalityReport = {
  readonly contract: VitalityReportVersion;
  readonly source: VitalitySource;
  readonly window: { readonly from: number; readonly to: number };
  /** Exactly the fourteen indicators, each once (canonical order in reports written here). */
  readonly indicators: readonly VitalityIndicator[];
};

/** One town's column inside a cross-seed comparison. */
export type VitalityComparisonTown = {
  readonly townId: string;
  readonly seed: string;
  readonly indicators: readonly VitalityIndicator[];
};

/**
 * Same definition, different seeds: which signs differ and by how much. A sign that is not
 * comparable in every column says why; a distance is only reported when all columns are measured.
 */
export type VitalityComparisonReport = {
  readonly contract: VitalityReportVersion;
  readonly window: { readonly from: number; readonly to: number };
  readonly definition: {
    readonly definitionId?: string;
    readonly definitionDigest?: string;
    readonly sourceRevision?: string;
  };
  readonly towns: readonly VitalityComparisonTown[];
  readonly divergence: readonly {
    readonly id: VitalityIndicatorId;
    readonly status: 'measured' | 'insufficient-data';
    readonly reason?: string;
    readonly values: readonly {
      readonly townId: string;
      readonly status: VitalityMeasurementStatus;
      readonly value?: number;
    }[];
    readonly distance?: number;
  }[];
};

function windowOf(record: Record<string, unknown>, path: string) {
  const window = expectRecord(record.window, `${path}.window`);
  const from = expectNumber(window, 'from', `${path}.window`, { minimum: 0 });
  const to = expectNumber(window, 'to', `${path}.window`, { minimum: 0 });
  if (to < from) throw new Error(`invalid-contract:${path}.window:expected-to-at-or-after-from`);
  return { from, to };
}

function components(record: Record<string, unknown>, path: string): void {
  if (record.components === undefined) return;
  expectArray(record, 'components', path, (entry, entryPath) => {
    const component = expectRecord(entry, entryPath);
    expectString(component, 'id', entryPath, { nonEmpty: true });
    expectNumber(component, 'value', entryPath);
    optionalString(component, 'unit', entryPath);
    optionalString(component, 'label', entryPath);
    return component;
  });
}

function measurement(value: unknown, path: string): VitalityMeasurement {
  const record = expectRecord(value, path);
  const status = expectEnum(record, 'status', path, VITALITY_MEASUREMENT_STATUSES);
  switch (status) {
    case 'measured':
      expectNumber(record, 'value', path);
      components(record, path);
      if (record.byCategory !== undefined)
        expectArray(record, 'byCategory', path, (entry, entryPath) => {
          const category = expectRecord(entry, entryPath);
          expectString(category, 'category', entryPath, { nonEmpty: true });
          expectNumber(category, 'value', entryPath);
          return category;
        });
      break;
    case 'insufficient-data':
      expectString(record, 'reason', path, { nonEmpty: true });
      optionalNumber(record, 'observed', path, { minimum: 0 });
      optionalNumber(record, 'minimum', path, { minimum: 0 });
      break;
    case 'not-applicable':
      expectString(record, 'reason', path, { nonEmpty: true });
      break;
  }
  return checked<VitalityMeasurement>(record);
}

function indicator(value: unknown, path: string): VitalityIndicator {
  const record = expectRecord(value, path);
  expectEnum(record, 'id', path, VITALITY_INDICATOR_IDS);
  expectEnum(record, 'evidence', path, VITALITY_EVIDENCE_GRADES);
  windowOf(record, path);
  measurement(record.measurement, `${path}.measurement`);
  return checked<VitalityIndicator>(record);
}

function assertComplete(indicators: readonly VitalityIndicator[], path: string): void {
  const seen = new Set<string>();
  for (const [index, entry] of indicators.entries()) {
    if (seen.has(entry.id))
      throw new Error(`invalid-contract:${path}[${index}]:duplicate-indicator:${entry.id}`);
    seen.add(entry.id);
  }
  for (const id of VITALITY_INDICATOR_IDS)
    if (!seen.has(id)) throw new Error(`invalid-contract:${path}:missing-indicator:${id}`);
}

function source(value: unknown, path: string): VitalitySource {
  const record = expectRecord(value, path);
  expectString(record, 'townId', path, { nonEmpty: true });
  expectString(record, 'seed', path, { nonEmpty: true });
  expectString(record, 'manifestDigest', path, { nonEmpty: true });
  optionalString(record, 'definitionId', path, { nonEmpty: true });
  optionalString(record, 'definitionDigest', path, { nonEmpty: true });
  optionalString(record, 'sourceRevision', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { integer: true, minimum: 0 });
  expectNumber(record, 'residentDays', path, { minimum: 0 });
  optionalString(record, 'driver', path);
  optionalString(record, 'model', path);
  return checked<VitalitySource>(record);
}

/**
 * Structural validation for one town's vitality report. Throws `invalid-contract:<path>:<what>`
 * on the first problem; unknown properties are accepted.
 */
export function parseVitalityReport(value: unknown): VitalityReport {
  const path = 'vitality-report';
  const record = expectRecord(value, path);
  const contract = expectString(record, 'contract', path);
  if (contract !== VITALITY_REPORT_VERSION)
    throw new Error(`invalid-contract:${path}.contract:expected-${VITALITY_REPORT_VERSION}`);
  source(record.source, `${path}.source`);
  windowOf(record, path);
  const indicators = expectArray(record, 'indicators', path, indicator);
  assertComplete(indicators, `${path}.indicators`);
  return checked<VitalityReport>(record);
}

/**
 * Structural validation for a cross-seed comparison. Throws `invalid-contract:<path>:<what>`.
 */
export function parseVitalityComparisonReport(value: unknown): VitalityComparisonReport {
  const path = 'vitality-comparison';
  const record = expectRecord(value, path);
  const contract = expectString(record, 'contract', path);
  if (contract !== VITALITY_REPORT_VERSION)
    throw new Error(`invalid-contract:${path}.contract:expected-${VITALITY_REPORT_VERSION}`);
  windowOf(record, path);
  const definition = expectRecord(record.definition, `${path}.definition`);
  optionalString(definition, 'definitionId', `${path}.definition`, { nonEmpty: true });
  optionalString(definition, 'definitionDigest', `${path}.definition`, { nonEmpty: true });
  optionalString(definition, 'sourceRevision', `${path}.definition`, { nonEmpty: true });
  const towns = expectArray(record, 'towns', path, (entry, entryPath) => {
    const town = expectRecord(entry, entryPath);
    expectString(town, 'townId', entryPath, { nonEmpty: true });
    expectString(town, 'seed', entryPath, { nonEmpty: true });
    const indicators = expectArray(town, 'indicators', entryPath, indicator);
    assertComplete(indicators, `${entryPath}.indicators`);
    return town;
  });
  if (towns.length < 2)
    throw new Error(`invalid-contract:${path}.towns:expected-at-least-two-towns`);
  const seeds = new Set(towns.map((town) => town.seed));
  if (seeds.size !== towns.length) throw new Error(`invalid-contract:${path}.towns:duplicate-seed`);
  expectArray(record, 'divergence', path, (entry, entryPath) => {
    const divergence = expectRecord(entry, entryPath);
    expectEnum(divergence, 'id', entryPath, VITALITY_INDICATOR_IDS);
    expectEnum(divergence, 'status', entryPath, ['measured', 'insufficient-data'] as const);
    optionalString(divergence, 'reason', entryPath);
    if (divergence.status === 'insufficient-data')
      expectString(divergence, 'reason', entryPath, { nonEmpty: true });
    expectArray(divergence, 'values', entryPath, (item, itemPath) => {
      const value = expectRecord(item, itemPath);
      expectString(value, 'townId', itemPath, { nonEmpty: true });
      expectEnum(value, 'status', itemPath, VITALITY_MEASUREMENT_STATUSES);
      optionalNumber(value, 'value', itemPath);
      return value;
    });
    optionalNumber(divergence, 'distance', entryPath, { minimum: 0 });
    return divergence;
  });
  return checked<VitalityComparisonReport>(record);
}

/** True when the value is a valid single-town report; never throws. */
export function isVitalityReport(value: unknown): value is VitalityReport {
  try {
    parseVitalityReport(value);
    return true;
  } catch {
    return false;
  }
}

/** True when the value is a valid comparison report; never throws. */
export function isVitalityComparisonReport(value: unknown): value is VitalityComparisonReport {
  try {
    parseVitalityComparisonReport(value);
    return true;
  } catch {
    return false;
  }
}

/** Content address of a vitality report: the same numbers and source give the same digest. */
export function vitalityReportDigest(report: VitalityReport): string {
  return canonicalJsonDigest(report);
}

/** Content address of a comparison report. */
export function vitalityComparisonDigest(report: VitalityComparisonReport): string {
  return canonicalJsonDigest(report);
}
