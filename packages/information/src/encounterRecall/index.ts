/**
 * `encounter-recall-v1` fold (RFC W2b §4 D14, §9 invariant 15).
 *
 * Only the already-bounded `nearby` sighting view feeds this table: at most one record per
 * (resident, other) pair, incremented when the pair is seen together. No town-wide pair counting
 * happens here, and the fragment a resident reads carries a count and a date, never a score.
 */
import {
  ENCOUNTER_RECALL_VERSION,
  assertEncounterRecallTerms,
  type EncounterRecallFragment,
  type EncounterRecallTerms,
} from '../encounterRecall';

export type EncounterSighting = {
  readonly metCount: number;
  readonly lastSeenAt: number;
  readonly lastPlaceId?: string;
};

export type EncounterRecallState = {
  readonly sightings: Readonly<Record<string, Readonly<Record<string, EncounterSighting>>>>;
};

export const emptyEncounterRecall = (): EncounterRecallState => ({ sightings: {} });

/** One committed sighting; the pair's count increases and the latest place and time win. */
export function recordSighting(
  state: EncounterRecallState,
  input: {
    readonly residentId: string;
    readonly otherId: string;
    readonly placeId: string;
    readonly at: number;
  },
): EncounterRecallState {
  const current = state.sightings[input.residentId]?.[input.otherId];
  const sighting: EncounterSighting = {
    metCount: (current?.metCount ?? 0) + 1,
    lastSeenAt: Math.max(current?.lastSeenAt ?? 0, input.at),
    lastPlaceId: input.placeId,
  };
  return {
    sightings: {
      ...state.sightings,
      [input.residentId]: {
        ...(state.sightings[input.residentId] ?? {}),
        [input.otherId]: sighting,
      },
    },
  };
}

/**
 * The encounter facts a bounded look implies: one per other person present, capped by the
 * definition's fragment bound. It never scans the whole town, only the people in the view.
 */
export function decideEncounterRecords(input: {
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
  return input.presentIds
    .filter((id) => id !== input.residentId)
    .sort((a, b) => a.localeCompare(b, 'en'))
    .slice(0, Math.max(0, input.maxRecords))
    .map((otherId) => ({
      residentId: input.residentId,
      otherId,
      placeId: input.placeId,
      at: input.at,
    }));
}

/** The self-only fragments, most recently seen first, bounded by the definition. */
export function encounterFragments(
  state: EncounterRecallState,
  residentId: string,
  terms: EncounterRecallTerms,
): readonly EncounterRecallFragment[] {
  assertEncounterRecallTerms(terms);
  const own = state.sightings[residentId] ?? {};
  return Object.keys(own)
    .sort((a, b) => {
      const left = own[a]!;
      const right = own[b]!;
      if (left.lastSeenAt !== right.lastSeenAt) return right.lastSeenAt - left.lastSeenAt;
      return a.localeCompare(b, 'en');
    })
    .slice(0, terms.maxFragments)
    .map((otherId) => {
      const sighting = own[otherId]!;
      return {
        version: ENCOUNTER_RECALL_VERSION,
        residentId,
        otherId,
        metCount: sighting.metCount,
        lastSeenAt: sighting.lastSeenAt,
        ...(sighting.lastPlaceId === undefined ? {} : { lastPlaceId: sighting.lastPlaceId }),
      };
    });
}
