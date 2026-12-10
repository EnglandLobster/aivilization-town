/**
 * The W2a observation layer: six read-only cards plus the first batch of organic-maturity and
 * six-source indicators.
 *
 * Every value is folded from committed facts (or the projection the facts produced). A panel with
 * no recorded fact is absent or reports `null` with a reason; it is never filled with a zero that
 * would read as a measurement. The one derived number per card (a share, a ratio, a rate) always
 * prints its numerator and denominator beside it.
 *
 * Nothing here is a "liveability score" or a ranking: the environment card carries the raw physical
 * readings, and the metrics are for the observer only (AGENTS.md §3, RFC §6).
 */
import {
  checked,
  expectArray,
  expectNumber,
  expectRecord,
  expectString,
  optionalNumber,
  optionalString,
} from './validation';

export const SOCIETY_W2A_VERSION = 'society-w2a-v1' as const;
export type SocietyW2aVersion = typeof SOCIETY_W2A_VERSION;

export type SocietyW2aDistrictFlow = {
  readonly locationId: string;
  readonly displayName?: string;
  readonly kind: string;
  readonly arrivals: number;
  readonly present: number;
  /** A third place is a recorded non-home, non-production gathering place; no score is implied. */
  readonly thirdPlace: boolean;
};

export type SocietyW2aBuiltStock = {
  readonly buildingId: string;
  readonly parcelId: string;
  readonly use?: string;
  readonly areaM2?: number;
  readonly condition?: number;
  readonly floors?: number;
  readonly changes: readonly (
    | 'completed'
    | 'renovated'
    | 'added-floor'
    | 'use-changed'
    | 'demolished'
  )[];
};

export type SocietyW2aPopulation = {
  /** Stage counts, recorded or derived from stage facts; absent when no stage is known. */
  readonly stages: readonly { readonly stage: string; readonly count: number }[];
  readonly flows: {
    readonly born: number;
    readonly brainThresholds: number;
    readonly retired: number;
    readonly pregnancies: number;
    readonly guardianships: number;
    readonly inheritancesInCustody: number;
  };
};

export type SocietyW2aUtility = {
  readonly connectionId: string;
  readonly carrier?: string;
  readonly mode?: string;
  readonly quantity: number;
  readonly billed: number;
  readonly rationed: number;
  readonly ruleId?: string;
};

export type SocietyW2aEnvironmentReading = {
  readonly locationId: string;
  readonly pollution?: number;
  readonly noise?: number;
  readonly wastePile?: number;
  readonly exposures: number;
};

export type SocietyW2aWasteFlow = {
  readonly locationId: string;
  readonly collected: number;
  readonly processed: number;
};

export type SocietyW2aVisitorFlow = {
  readonly visitorId: string;
  readonly arrived: boolean;
  readonly departed: boolean;
  readonly leftover?: number;
  /** Recorded trades where the visitor was a party; it is a count, not a rating. */
  readonly trades: number;
  readonly spending: number;
};

export type SocietyW2aOrgScale = {
  readonly enterpriseId: string;
  readonly employeeCount: number;
  readonly wakesPerEmployeeDay: number | null;
};

export type SocietyW2aMetrics = {
  readonly organicMaturity: {
    readonly newAreaM2: number;
    readonly renovatedAreaM2: number;
    readonly newEnterprises: number;
    readonly births: number;
    readonly brainThresholds: number;
    readonly organisationScale: readonly SocietyW2aOrgScale[];
  };
  readonly sixSource: {
    readonly talkAction: {
      readonly communications: number;
      readonly actions: number;
      readonly ratio: number | null;
    };
    readonly interrupt: {
      readonly interruptWakes: number;
      readonly totalWakes: number | null;
      readonly share: number | null;
      /** The same share when the filter is off, supplied by a comparison run; never guessed. */
      readonly shareWithoutFilter: number | null;
    };
    readonly wakesPerFullResidentDay: {
      readonly wakes: number | null;
      readonly fullResidentDays: number | null;
      readonly value: number | null;
      readonly visitorsExcluded: boolean;
    };
    readonly valueComposition: {
      readonly intermediateInputRate: number | null;
      readonly householdSavingRate: number | null;
      readonly income: {
        readonly wages: number;
        readonly businessIncome: number;
        readonly transfers: number;
        readonly property: number;
        readonly total: number;
      } | null;
    };
    readonly dailyDomains: {
      readonly totalMs: number;
      readonly domains: readonly {
        readonly domain: 'sleep' | 'work' | 'chores' | 'shopping' | 'leisure' | 'other';
        readonly ms: number;
        readonly share: number;
      }[];
    };
  };
};

export type SocietyW2aLayer = {
  readonly version: SocietyW2aVersion;
  readonly districts: readonly SocietyW2aDistrictFlow[];
  readonly builtStock: readonly SocietyW2aBuiltStock[];
  readonly population: SocietyW2aPopulation;
  readonly utilities: readonly SocietyW2aUtility[];
  readonly environment: readonly SocietyW2aEnvironmentReading[];
  readonly waste: readonly SocietyW2aWasteFlow[];
  readonly visitors: readonly SocietyW2aVisitorFlow[];
  readonly metrics: SocietyW2aMetrics;
};

type Record_ = Record<string, unknown>;

function optionalRatio(record: Record_, key: string, path: string): number | null {
  const value = record[key];
  if (value === null) return null;
  return expectNumber(record, key, path, { minimum: 0 });
}

function count(record: Record_, key: string, path: string): number {
  return expectNumber(record, key, path, { integer: true, minimum: 0 });
}

function maybeString(record: Record_, key: string, path: string): string | undefined {
  return optionalString(record, key, path);
}

function districts(value: unknown, path: string): readonly SocietyW2aDistrictFlow[] {
  const container = expectRecord(value, path);
  return expectArray(container, 'districts', path, (entry, entryPath) => {
    const record = expectRecord(entry, entryPath);
    expectString(record, 'locationId', entryPath, { nonEmpty: true });
    maybeString(record, 'displayName', entryPath);
    expectString(record, 'kind', entryPath, { nonEmpty: true });
    count(record, 'arrivals', entryPath);
    count(record, 'present', entryPath);
    if (typeof record.thirdPlace !== 'boolean')
      throw new Error(`invalid-contract:${entryPath}.thirdPlace:expected-boolean`);
    return checked<SocietyW2aDistrictFlow>(record);
  });
}

function builtStock(value: unknown, path: string): readonly SocietyW2aBuiltStock[] {
  const container = expectRecord(value, path);
  return expectArray(container, 'builtStock', path, (entry, entryPath) => {
    const record = expectRecord(entry, entryPath);
    expectString(record, 'buildingId', entryPath, { nonEmpty: true });
    expectString(record, 'parcelId', entryPath, { nonEmpty: true });
    maybeString(record, 'use', entryPath);
    optionalNumber(record, 'areaM2', entryPath, { minimum: 0 });
    optionalNumber(record, 'condition', entryPath, { minimum: 0 });
    optionalNumber(record, 'floors', entryPath, { integer: true, minimum: 0 });
    expectArray(record, 'changes', entryPath, (change, changePath) => {
      if (
        change !== 'completed' &&
        change !== 'renovated' &&
        change !== 'added-floor' &&
        change !== 'use-changed' &&
        change !== 'demolished'
      )
        throw new Error(`invalid-contract:${changePath}:unknown-built-stock-change`);
      return change;
    });
    return checked<SocietyW2aBuiltStock>(record);
  });
}

function population(value: unknown, path: string): SocietyW2aPopulation {
  const record = expectRecord(value, path);
  expectArray(record, 'stages', path, (entry, entryPath) => {
    const stage = expectRecord(entry, entryPath);
    expectString(stage, 'stage', entryPath, { nonEmpty: true });
    count(stage, 'count', entryPath);
    return checked<{ stage: string; count: number }>(stage);
  });
  const flows = expectRecord(record.flows, `${path}.flows`);
  for (const key of [
    'born',
    'brainThresholds',
    'retired',
    'pregnancies',
    'guardianships',
    'inheritancesInCustody',
  ] as const)
    count(flows, key, `${path}.flows`);
  return checked<SocietyW2aPopulation>(record);
}

function utilities(value: unknown, path: string): readonly SocietyW2aUtility[] {
  const container = expectRecord(value, path);
  return expectArray(container, 'utilities', path, (entry, entryPath) => {
    const record = expectRecord(entry, entryPath);
    expectString(record, 'connectionId', entryPath, { nonEmpty: true });
    maybeString(record, 'carrier', entryPath);
    maybeString(record, 'mode', entryPath);
    for (const key of ['quantity', 'billed', 'rationed'] as const)
      expectNumber(record, key, entryPath, { minimum: 0 });
    maybeString(record, 'ruleId', entryPath);
    return checked<SocietyW2aUtility>(record);
  });
}

function environment(value: unknown, path: string): readonly SocietyW2aEnvironmentReading[] {
  const container = expectRecord(value, path);
  return expectArray(container, 'environment', path, (entry, entryPath) => {
    const record = expectRecord(entry, entryPath);
    expectString(record, 'locationId', entryPath, { nonEmpty: true });
    for (const key of ['pollution', 'noise', 'wastePile'] as const)
      optionalNumber(record, key, entryPath, { minimum: 0 });
    count(record, 'exposures', entryPath);
    return checked<SocietyW2aEnvironmentReading>(record);
  });
}

function waste(value: unknown, path: string): readonly SocietyW2aWasteFlow[] {
  const container = expectRecord(value, path);
  return expectArray(container, 'waste', path, (entry, entryPath) => {
    const record = expectRecord(entry, entryPath);
    expectString(record, 'locationId', entryPath, { nonEmpty: true });
    expectNumber(record, 'collected', entryPath, { minimum: 0 });
    expectNumber(record, 'processed', entryPath, { minimum: 0 });
    return checked<SocietyW2aWasteFlow>(record);
  });
}

function visitors(value: unknown, path: string): readonly SocietyW2aVisitorFlow[] {
  const container = expectRecord(value, path);
  return expectArray(container, 'visitors', path, (entry, entryPath) => {
    const record = expectRecord(entry, entryPath);
    expectString(record, 'visitorId', entryPath, { nonEmpty: true });
    for (const key of ['arrived', 'departed'] as const)
      if (typeof record[key] !== 'boolean')
        throw new Error(`invalid-contract:${entryPath}.${key}:expected-boolean`);
    optionalNumber(record, 'leftover', entryPath, { minimum: 0 });
    count(record, 'trades', entryPath);
    expectNumber(record, 'spending', entryPath, { minimum: 0 });
    return checked<SocietyW2aVisitorFlow>(record);
  });
}

function metrics(value: unknown, path: string): SocietyW2aMetrics {
  const record = expectRecord(value, path);
  const organic = expectRecord(record.organicMaturity, `${path}.organicMaturity`);
  for (const key of [
    'newAreaM2',
    'renovatedAreaM2',
    'newEnterprises',
    'births',
    'brainThresholds',
  ] as const)
    expectNumber(organic, key, `${path}.organicMaturity`, { minimum: 0 });
  expectArray(organic, 'organisationScale', `${path}.organicMaturity`, (entry, entryPath) => {
    const scale = expectRecord(entry, entryPath);
    expectString(scale, 'enterpriseId', entryPath, { nonEmpty: true });
    count(scale, 'employeeCount', entryPath);
    optionalRatio(scale, 'wakesPerEmployeeDay', entryPath);
    return checked<SocietyW2aOrgScale>(scale);
  });
  const six = expectRecord(record.sixSource, `${path}.sixSource`);
  const talk = expectRecord(six.talkAction, `${path}.sixSource.talkAction`);
  count(talk, 'communications', `${path}.sixSource.talkAction`);
  count(talk, 'actions', `${path}.sixSource.talkAction`);
  optionalRatio(talk, 'ratio', `${path}.sixSource.talkAction`);
  const interrupt = expectRecord(six.interrupt, `${path}.sixSource.interrupt`);
  count(interrupt, 'interruptWakes', `${path}.sixSource.interrupt`);
  optionalRatio(interrupt, 'totalWakes', `${path}.sixSource.interrupt`);
  optionalRatio(interrupt, 'share', `${path}.sixSource.interrupt`);
  optionalRatio(interrupt, 'shareWithoutFilter', `${path}.sixSource.interrupt`);
  const wakes = expectRecord(
    six.wakesPerFullResidentDay,
    `${path}.sixSource.wakesPerFullResidentDay`,
  );
  optionalRatio(wakes, 'wakes', `${path}.sixSource.wakesPerFullResidentDay`);
  optionalRatio(wakes, 'fullResidentDays', `${path}.sixSource.wakesPerFullResidentDay`);
  optionalRatio(wakes, 'value', `${path}.sixSource.wakesPerFullResidentDay`);
  if (typeof wakes.visitorsExcluded !== 'boolean')
    throw new Error(
      `invalid-contract:${path}.sixSource.wakesPerFullResidentDay.visitorsExcluded:expected-boolean`,
    );
  const valueComposition = expectRecord(six.valueComposition, `${path}.sixSource.valueComposition`);
  optionalRatio(valueComposition, 'intermediateInputRate', `${path}.sixSource.valueComposition`);
  optionalRatio(valueComposition, 'householdSavingRate', `${path}.sixSource.valueComposition`);
  if (valueComposition.income !== null) {
    const income = expectRecord(
      valueComposition.income,
      `${path}.sixSource.valueComposition.income`,
    );
    for (const key of ['wages', 'businessIncome', 'transfers', 'property', 'total'] as const)
      expectNumber(income, key, `${path}.sixSource.valueComposition.income`, { minimum: 0 });
  }
  const daily = expectRecord(six.dailyDomains, `${path}.sixSource.dailyDomains`);
  expectNumber(daily, 'totalMs', `${path}.sixSource.dailyDomains`, { minimum: 0 });
  expectArray(daily, 'domains', `${path}.sixSource.dailyDomains`, (entry, entryPath) => {
    const row = expectRecord(entry, entryPath);
    if (
      row.domain !== 'sleep' &&
      row.domain !== 'work' &&
      row.domain !== 'chores' &&
      row.domain !== 'shopping' &&
      row.domain !== 'leisure' &&
      row.domain !== 'other'
    )
      throw new Error(`invalid-contract:${entryPath}.domain:unknown-daily-domain`);
    expectNumber(row, 'ms', entryPath, { minimum: 0 });
    expectNumber(row, 'share', entryPath, { minimum: 0, maximum: 1 });
    return checked<{
      domain: SocietyW2aMetrics['sixSource']['dailyDomains']['domains'][number]['domain'];
      ms: number;
      share: number;
    }>(row);
  });
  return checked<SocietyW2aMetrics>(record);
}

/** Structural validation for the W2a layer; unknown properties are accepted. */
export function parseSocietyW2aLayer(value: unknown): SocietyW2aLayer {
  const path = 'society-observation.w2a';
  const record = expectRecord(value, path);
  const version = expectString(record, 'version', path, { nonEmpty: true });
  if (version !== SOCIETY_W2A_VERSION)
    throw new Error(`invalid-contract:${path}.version:expected-${SOCIETY_W2A_VERSION}`);
  districts(record, path);
  builtStock(record, path);
  population(record.population, path);
  utilities(record, path);
  environment(record, path);
  waste(record, path);
  visitors(record, path);
  metrics(record.metrics, path);
  return checked<SocietyW2aLayer>(record);
}
