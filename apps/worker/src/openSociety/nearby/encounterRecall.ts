/**
 * `encounter-recall-v1` runtime (Track L2, RFC W2b §4 D14).
 *
 * The fold keeps one bounded sighting row per (resident, other) pair; the fragment a resident's own
 * context may show carries a count and a date, never a score. Records are only produced from a
 * bounded `nearby` view, so a crowd never turns into pairwise counting.
 */
import {
  emptyEncounterRecall,
  recordSighting,
  encounterFragments,
  decideEncounterRecords,
  type EncounterRecallState,
  type EncounterRecallTerms,
  type EncounterRecallFragment,
} from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';

const sightingsOf = (state: Readonly<Record<string, unknown>>): EncounterRecallState => ({
  sightings:
    (state['sightings'] as EncounterRecallState['sightings']) ?? emptyEncounterRecall().sightings,
});

/** Fold one committed sighting. */
export function applyEncounterRecallStateEvent(
  state: Readonly<Record<string, unknown>>,
  event: WorldEvent,
): Readonly<Record<string, unknown>> | undefined {
  if (event.type !== 'EncounterRecorded') return undefined;
  const next = recordSighting(sightingsOf(state), {
    residentId: event.payload.residentId,
    otherId: event.payload.otherId,
    placeId: event.payload.placeId,
    at: event.payload.at,
  });
  return { sightings: next.sightings };
}

/** The sighting facts one bounded look implies (one per person present, capped). */
export function encountersFromView(input: {
  readonly residentId: string;
  readonly placeId: string;
  readonly at: number;
  readonly presentIds: readonly string[];
  readonly maxRecords: number;
}): readonly {
  readonly residentId: string;
  readonly otherId: string;
  readonly placeId: string;
  readonly at: number;
}[] {
  return decideEncounterRecords(input);
}

/** The self-only fragments a resident may read, most recent first and bounded. */
export function encounterRecallFragments(
  state: Readonly<Record<string, unknown>>,
  residentId: string,
  terms: EncounterRecallTerms,
): readonly EncounterRecallFragment[] {
  return encounterFragments(sightingsOf(state), residentId, terms);
}

/** True when this module owns an event; used by the registry test. */
export function isEncounterRecallEvent(event: WorldEvent): boolean {
  return event.type === 'EncounterRecorded';
}
