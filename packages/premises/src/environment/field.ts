/**
 * `environment-field-v1` place-level field ledger (Track U, RFC §4 D12).
 *
 * A field is computed only from committed facts (byproduct sources and uncollected waste stocks),
 * bounded by its ceiling, and decays by a first-order law. W2a fields never diffuse: the ledger key
 * is the exact place, and no read ever looks at a neighbour.
 *
 * Reading is analytic: `origin × exp(−decayPerDay × elapsedDays)` plus each source's own decayed
 * contribution. A single settlement across a span and any sequence of settlements over the same
 * span therefore agree within floating tolerance, and a replay reads the committed reading back.
 * No clock, no randomness, no I/O.
 */
import type {
  EnvironmentDoseResponse,
  EnvironmentFieldKind,
  EnvironmentFieldReading,
  EnvironmentFieldTerms,
} from '../environmentField';

export const ENVIRONMENT_FIELD_LEDGER_VERSION = 'environment-field-v1' as const;
const DAY_MS = 86_400_000;

export type EnvironmentFieldLaw = EnvironmentFieldTerms & {
  readonly readings: readonly EnvironmentFieldReading[];
  readonly doseResponses: readonly EnvironmentDoseResponse[];
};

export type EnvironmentFieldEntry = {
  readonly locationId: string;
  readonly kind: EnvironmentFieldKind;
  readonly reading: number;
  readonly at: number;
  readonly lastSettledAt: number;
};

export type EnvironmentFieldSource = {
  readonly locationId: string;
  readonly kind: EnvironmentFieldKind;
  readonly magnitude: number;
  readonly at: number;
  readonly source: 'byproduct' | 'waste-pile';
};

export type EnvironmentExposureFact = {
  readonly residentId: string;
  readonly locationId: string;
  readonly at: number;
  readonly kind: EnvironmentFieldKind;
  readonly dwellMs: number;
  readonly reading: number;
  readonly effect: number;
  readonly healthDelta: number;
  readonly sleepQualityDelta: number;
};

export type EnvironmentFieldLedger = {
  readonly version: typeof ENVIRONMENT_FIELD_LEDGER_VERSION;
  readonly law: EnvironmentFieldLaw;
  readonly entries: Readonly<Record<string, EnvironmentFieldEntry>>;
  readonly sources: readonly EnvironmentFieldSource[];
  readonly exposures: readonly EnvironmentExposureFact[];
};

export type EnvironmentFieldFact =
  | ({ readonly type: 'EnvironmentFieldSourceRecorded' } & Omit<EnvironmentFieldSource, never>)
  | {
      readonly type: 'EnvironmentFieldSettled';
      readonly locationId: string;
      readonly at: number;
      readonly kind: EnvironmentFieldKind;
      readonly reading: number;
      readonly exposedResidentId?: string;
      readonly effect?: number;
    }
  | ({ readonly type: 'EnvironmentExposureRecorded' } & EnvironmentExposureFact);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isMagnitude = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const time = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** `location\u0000kind`: a place's own field, never a neighbour's. */
export function environmentFieldKey(locationId: string, kind: EnvironmentFieldKind): string {
  return `${locationId}\u0000${kind}`;
}

export function emptyEnvironmentFieldLedger(law: EnvironmentFieldLaw): EnvironmentFieldLedger {
  return {
    version: ENVIRONMENT_FIELD_LEDGER_VERSION,
    law,
    entries: {},
    sources: [],
    exposures: [],
  };
}

function lawReadingFor(
  law: EnvironmentFieldLaw,
  kind: EnvironmentFieldKind,
): EnvironmentFieldReading | undefined {
  return law.readings.find((entry) => entry.kind === kind);
}

/** A bounded first-order decay of one reading from `from` to `at`. */
export function decayedReading(
  reading: number,
  from: number,
  at: number,
  decayPerDay: number,
  ceiling: number,
): number {
  if (!isMagnitude(reading) || !isMagnitude(ceiling) || ceiling <= 0)
    throw new Error('invalid-environment-field:reading');
  if (!time(from) || !time(at) || at < from) throw new Error('invalid-environment-field:time');
  if (!isMagnitude(decayPerDay) || decayPerDay > 1)
    throw new Error('invalid-environment-field:decay');
  const value = reading * Math.exp((-decayPerDay * (at - from)) / DAY_MS);
  return Math.min(ceiling, Math.max(0, value));
}

/** The committed reading at a place and instant, decayed from the last committed entry. */
export function fieldReadingAt(
  ledger: EnvironmentFieldLedger,
  locationId: string,
  kind: EnvironmentFieldKind,
  at: number,
): number {
  const entry = ledger.entries[environmentFieldKey(locationId, kind)];
  if (entry === undefined) return 0;
  const lawReading = lawReadingFor(ledger.law, kind);
  if (lawReading === undefined) return 0;
  return decayedReading(entry.reading, entry.at, at, lawReading.decayPerDay, lawReading.ceiling);
}

/**
 * Plan one settlement: the decayed reading plus every committed source not yet settled, each
 * decayed from its own instant, clamped to the ceiling. The place and kind are the only inputs;
 * nothing from a neighbouring place is read.
 */
export function planFieldSettlement(input: {
  readonly ledger: EnvironmentFieldLedger;
  readonly locationId: string;
  readonly kind: EnvironmentFieldKind;
  readonly at: number;
  /** A source computed from another committed fact (the waste pile), never guessed. */
  readonly extraSource?: number;
}): number {
  const { ledger, locationId, kind, at } = input;
  if (!isName(locationId) || !time(at)) throw new Error('invalid-environment-field:place');
  const lawReading = lawReadingFor(ledger.law, kind);
  if (lawReading === undefined) throw new Error('invalid-environment-field:kind');
  const entry = ledger.entries[environmentFieldKey(locationId, kind)];
  let reading = 0;
  if (entry !== undefined)
    reading = decayedReading(
      entry.reading,
      entry.at,
      at,
      lawReading.decayPerDay,
      lawReading.ceiling,
    );
  const settledThrough = entry?.lastSettledAt ?? -1;
  let sources = 0;
  for (const source of ledger.sources) {
    if (source.locationId !== locationId || source.kind !== kind || source.at <= settledThrough)
      continue;
    sources += decayedReading(
      source.magnitude,
      source.at,
      at,
      lawReading.decayPerDay,
      lawReading.ceiling,
    );
  }
  const extra = input.extraSource ?? 0;
  if (!isMagnitude(extra)) throw new Error('invalid-environment-field:source');
  return Math.min(lawReading.ceiling, Math.max(0, reading + sources + extra));
}

/** Apply one committed field fact. Throws `invalid-environment-field-ledger:<detail>`. */
export function applyEnvironmentFieldFact(
  ledger: EnvironmentFieldLedger,
  fact: EnvironmentFieldFact,
): EnvironmentFieldLedger {
  if (fact.type === 'EnvironmentFieldSourceRecorded') {
    if (!isName(fact.locationId) || !time(fact.at) || !isMagnitude(fact.magnitude))
      throw new Error('invalid-environment-field-ledger:source');
    if (fact.source !== 'byproduct' && fact.source !== 'waste-pile')
      throw new Error('invalid-environment-field-ledger:source-kind');
    if (lawReadingFor(ledger.law, fact.kind) === undefined)
      throw new Error('invalid-environment-field-ledger:kind');
    return {
      ...ledger,
      sources: [
        ...ledger.sources,
        {
          locationId: fact.locationId,
          kind: fact.kind,
          magnitude: fact.magnitude,
          at: fact.at,
          source: fact.source,
        },
      ],
    };
  }

  if (fact.type === 'EnvironmentFieldSettled') {
    if (!isName(fact.locationId) || !time(fact.at))
      throw new Error('invalid-environment-field-ledger:place');
    const lawReading = lawReadingFor(ledger.law, fact.kind);
    if (lawReading === undefined) throw new Error('invalid-environment-field-ledger:kind');
    if (!isMagnitude(fact.reading) || fact.reading > lawReading.ceiling)
      throw new Error('invalid-environment-field-ledger:reading');
    const key = environmentFieldKey(fact.locationId, fact.kind);
    const entry: EnvironmentFieldEntry = {
      locationId: fact.locationId,
      kind: fact.kind,
      reading: fact.reading,
      at: fact.at,
      lastSettledAt: fact.at,
    };
    return {
      ...ledger,
      entries: { ...ledger.entries, [key]: entry },
      sources: ledger.sources.filter(
        (source) =>
          !(
            source.locationId === fact.locationId &&
            source.kind === fact.kind &&
            source.at <= fact.at
          ),
      ),
    };
  }

  if (!isName(fact.residentId) || !isName(fact.locationId) || !time(fact.at))
    throw new Error('invalid-environment-field-ledger:exposure');
  if (lawReadingFor(ledger.law, fact.kind) === undefined)
    throw new Error('invalid-environment-field-ledger:kind');
  for (const key of ['dwellMs', 'effect', 'healthDelta', 'sleepQualityDelta'] as const)
    if (!isMagnitude(fact[key])) throw new Error(`invalid-environment-field-ledger:${key}`);
  if (!Number.isSafeInteger(fact.dwellMs))
    throw new Error('invalid-environment-field-ledger:dwell');
  if (fact.effect > 1) throw new Error('invalid-environment-field-ledger:effect');
  return {
    ...ledger,
    exposures: [
      ...ledger.exposures,
      {
        residentId: fact.residentId,
        locationId: fact.locationId,
        at: fact.at,
        kind: fact.kind,
        dwellMs: fact.dwellMs,
        reading: fact.reading,
        effect: fact.effect,
        healthDelta: fact.healthDelta,
        sleepQualityDelta: fact.sleepQualityDelta,
      },
    ],
  };
}
