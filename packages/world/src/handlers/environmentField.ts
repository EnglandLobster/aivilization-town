/**
 * `environment-field-v1` world handlers (Track U).
 *
 * The handler composes the two pure parts: the premises place ledger (decay, ceiling, waste-pile
 * source) and the society dose-response (health and sleep). It reads only committed facts, returns
 * a fact payload and changes nothing itself. The real field port below answers from that ledger.
 */
import {
  applyEnvironmentFieldFact,
  emptyEnvironmentFieldLedger,
  fieldReadingAt,
  planFieldSettlement,
  type EnvironmentFieldFact,
  type EnvironmentFieldLaw,
  type EnvironmentFieldLedger,
} from '@aivilization/premises';
import type { EnvironmentFieldKind } from '@aivilization/premises';
import type { EnvironmentFieldPort } from '../w2aPorts';
import { exposureDose, type ExposureDoseResponse } from '@aivilization/society';
import type { WorldProjection } from '../projection';
import { wastePileSources } from './wasteStock';

export function environmentFieldLedgerOf(
  projection: WorldProjection,
): EnvironmentFieldLedger | undefined {
  return projection.premises?.environmentFields;
}

export function enableEnvironmentFields(
  projection: WorldProjection,
  law: EnvironmentFieldLaw,
): WorldProjection {
  const premises = projection.premises;
  if (premises === undefined) throw new Error('environment-field-needs-premises');
  if (premises.environmentFields !== undefined)
    throw new Error('environment-field-already-enabled');
  return {
    ...projection,
    premises: { ...premises, environmentFields: emptyEnvironmentFieldLedger(law) },
  };
}

export function withEnvironmentFieldLedger(
  projection: WorldProjection,
  ledger: EnvironmentFieldLedger,
): WorldProjection {
  const premises = projection.premises;
  if (premises === undefined) throw new Error('environment-field-needs-premises');
  return { ...projection, premises: { ...premises, environmentFields: ledger } };
}

/** The committed waste pile at one place, the only extra source a settlement may read. */
function wastePileAt(projection: WorldProjection, locationId: string): number {
  return (
    wastePileSources(projection).find((source) => source.locationId === locationId)?.magnitude ?? 0
  );
}

/** A settlement fact planned from committed field sources and the uncollected waste pile. */
export function environmentFieldSettlementFact(
  projection: WorldProjection,
  input: { readonly locationId: string; readonly kind: EnvironmentFieldKind; readonly at: number },
): Extract<EnvironmentFieldFact, { readonly type: 'EnvironmentFieldSettled' }> {
  const ledger = environmentFieldLedgerOf(projection);
  if (ledger === undefined) throw new Error('environment-field-not-enabled');
  const reading = planFieldSettlement({
    ledger,
    locationId: input.locationId,
    kind: input.kind,
    at: input.at,
    ...(input.kind === 'waste-pile'
      ? { extraSource: wastePileAt(projection, input.locationId) }
      : {}),
  });
  const fact = {
    type: 'EnvironmentFieldSettled',
    locationId: input.locationId,
    at: input.at,
    kind: input.kind,
    reading,
  } satisfies Extract<EnvironmentFieldFact, { readonly type: 'EnvironmentFieldSettled' }>;
  applyEnvironmentFieldFact(ledger, fact);
  return fact;
}

/** The society dose-response the definition pairs with a field kind. */
export function fieldDoseResponse(
  law: EnvironmentFieldLaw,
  kind: EnvironmentFieldKind,
): ExposureDoseResponse | undefined {
  const response = law.doseResponses.find((entry) => entry.fieldKind === kind);
  return response === undefined
    ? undefined
    : {
        fieldKind: response.fieldKind,
        threshold: response.threshold,
        maxEffect: response.maxEffect,
      };
}

/**
 * Exposure = the body's dwell at the place times the committed reading, through the bounded
 * dose-response. The fact carries the resulting health and sleep deltas; the applier applies them.
 */
export function environmentExposureFact(
  projection: WorldProjection,
  input: {
    readonly residentId: string;
    readonly locationId: string;
    readonly kind: EnvironmentFieldKind;
    readonly at: number;
    readonly dwellMs: number;
    readonly reading?: number;
  },
): Extract<EnvironmentFieldFact, { readonly type: 'EnvironmentExposureRecorded' }> {
  const ledger = environmentFieldLedgerOf(projection);
  if (ledger === undefined) throw new Error('environment-field-not-enabled');
  const response = fieldDoseResponse(ledger.law, input.kind);
  if (response === undefined) throw new Error('environment-field:no-dose-response');
  const lawReading = ledger.law.readings.find((entry) => entry.kind === input.kind);
  if (lawReading === undefined) throw new Error('environment-field:no-reading-law');
  const reading = input.reading ?? fieldReadingAt(ledger, input.locationId, input.kind, input.at);
  const outcome = exposureDose({
    reading,
    ceiling: lawReading.ceiling,
    dwellMs: input.dwellMs,
    response,
  });
  const fact = {
    type: 'EnvironmentExposureRecorded',
    residentId: input.residentId,
    locationId: input.locationId,
    at: input.at,
    kind: input.kind,
    dwellMs: input.dwellMs,
    reading,
    effect: outcome.effect,
    healthDelta: outcome.healthDelta,
    sleepQualityDelta: outcome.sleepQualityDelta,
  } satisfies Extract<EnvironmentFieldFact, { readonly type: 'EnvironmentExposureRecorded' }>;
  applyEnvironmentFieldFact(ledger, fact);
  return fact;
}

/** The real field-reading binding: a bounded reading at the exact place, `0` when none exists. */
export function createEnvironmentFieldPort(
  projection: Pick<WorldProjection, 'premises'>,
): EnvironmentFieldPort {
  return {
    readingAt: (locationId, kind, at) => {
      const ledger = projection.premises?.environmentFields;
      if (ledger === undefined) return 0;
      return fieldReadingAt(ledger, locationId, kind, at);
    },
  };
}

/** A narrow read for one place and kind; never consults a neighbouring place. */
export function environmentReadingAt(
  projection: Pick<WorldProjection, 'premises'>,
  locationId: string,
  kind: EnvironmentFieldKind,
  at: number,
): number {
  return createEnvironmentFieldPort(projection).readingAt(locationId, kind, at);
}
