import { initialResidentMoodState } from '@aivilization/society';
import type { WorldEvent } from '../events';
import { assertWorldMoodState, type WorldMoodState } from '../mood';
import type { WorldProjection } from '../projection';
import { cowSet } from '../projectionDraft';

/**
 * resident-mood-v1 projection. It only stores what the events already decided; it never recomputes
 * mood, illness or efficiency. Towns without the policy never receive these events, so the optional
 * slice stays absent and their projection bytes are unchanged.
 */
export function applyMoodProjection(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'MoodChanged': {
      const payload = event.payload;
      const existing = projection.moodByAgent?.[payload.agentId];
      if (
        existing !== undefined &&
        (existing.mood !== payload.previous.mood || existing.stress !== payload.previous.stress)
      ) {
        throw new Error(`resident mood previous mismatch for ${payload.agentId}`);
      }
      const next: WorldMoodState = {
        ...(existing ?? {
          ...initialResidentMoodState({ version: payload.policyVersion }),
          moodSettledAt: 0,
          recentLaborMs: 0,
          laborBuckets: [],
        }),
        mood: payload.next.mood,
        stress: payload.next.stress,
        recentLaborMs: payload.recentLaborMs,
        laborBuckets: payload.laborBuckets,
        moodSettledAt: payload.moodSettledAt,
      };
      assertWorldMoodState(next);
      return {
        ...projection,
        moodByAgent: cowSet('moodByAgent', projection.moodByAgent ?? {}, payload.agentId, next),
      };
    }
    case 'ResidentIllnessChanged': {
      const payload = event.payload;
      const existing = projection.moodByAgent?.[payload.agentId];
      if (payload.status === 'started') {
        if (existing?.illness !== undefined) {
          throw new Error(`resident already ill for ${payload.agentId}`);
        }
        const next: WorldMoodState = {
          ...(existing ?? {
            ...initialResidentMoodState({ version: payload.policyVersion }),
            moodSettledAt: payload.settledAt,
            recentLaborMs: 0,
            laborBuckets: [],
          }),
          illness: payload.illness,
        };
        assertWorldMoodState(next);
        return {
          ...projection,
          moodByAgent: cowSet('moodByAgent', projection.moodByAgent ?? {}, payload.agentId, next),
        };
      }
      if (existing?.illness === undefined) {
        throw new Error(`resident is not ill for ${payload.agentId}`);
      }
      if (existing.illness.id !== payload.previous.id) {
        throw new Error(`resident illness mismatch for ${payload.agentId}`);
      }
      const { illness: _ended, ...withoutIllness } = existing;
      void _ended;
      return {
        ...projection,
        moodByAgent: cowSet(
          'moodByAgent',
          projection.moodByAgent ?? {},
          payload.agentId,
          withoutIllness,
        ),
      };
    }
    case 'ResidentMealRecorded': {
      const payload = event.payload;
      const existing = projection.moodByAgent?.[payload.agentId];
      const next: WorldMoodState = {
        ...(existing ?? {
          ...initialResidentMoodState({ version: payload.policyVersion }),
          moodSettledAt: payload.at,
          recentLaborMs: 0,
          laborBuckets: [],
        }),
        lastMeal: { at: payload.at, dietTier: payload.dietTier },
      };
      assertWorldMoodState(next);
      return {
        ...projection,
        moodByAgent: cowSet('moodByAgent', projection.moodByAgent ?? {}, payload.agentId, next),
      };
    }
    default:
      return undefined;
  }
}
