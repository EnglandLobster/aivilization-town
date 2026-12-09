/**
 * Brain-profile selection under `life-course-v2` (RFC §4 D8, §11 "儿童与过客推高成本").
 *
 * A ward is a body with no brain: zero model calls, zero canonical turns. Reaching the definition's
 * threshold grants the light profile deterministically; becoming an adult grants the full profile.
 * This module answers only "may this resident be called, and with what budget"; it never starts a
 * turn, and the answer comes from the committed life-course ledger, not from a caller's guess.
 */
import {
  residentAgeDays,
  residentBrainProfile,
  type BrainProfile,
  type LifeCourseState,
} from '@aivilization/society';

export type ResidentCognitionPlan = {
  readonly residentId: string;
  readonly profile: BrainProfile;
  /** 0 for a ward: the runtime must not call a model for this resident. */
  readonly callsAllowed: 0 | 1;
  /** Characters of context a light brain may receive; ignored when no call is allowed. */
  readonly contextChars: number;
  readonly reason: 'ward-has-no-brain' | 'brain-threshold-light' | 'adult-full';
};

const LIGHT_BRAIN_CONTEXT_CHARS = 2_400;
const FULL_BRAIN_CONTEXT_CHARS = 12_000;

export function residentCognitionPlan(
  state: LifeCourseState,
  residentId: string,
  nowMs: number,
): ResidentCognitionPlan {
  // Age is read for the ledger's consistency check; the committed profile is the authority.
  residentAgeDays(state, residentId, nowMs);
  const profile = residentBrainProfile(state, residentId);
  if (profile === 'none')
    return {
      residentId,
      profile,
      callsAllowed: 0,
      contextChars: 0,
      reason: 'ward-has-no-brain',
    };
  if (profile === 'light')
    return {
      residentId,
      profile,
      callsAllowed: 1,
      contextChars: LIGHT_BRAIN_CONTEXT_CHARS,
      reason: 'brain-threshold-light',
    };
  return {
    residentId,
    profile,
    callsAllowed: 1,
    contextChars: FULL_BRAIN_CONTEXT_CHARS,
    reason: 'adult-full',
  };
}

/** The one predicate a turn loop asks before spending a model call. */
export function mayCallResidentBrain(
  state: LifeCourseState,
  residentId: string,
  nowMs: number,
): boolean {
  return residentCognitionPlan(state, residentId, nowMs).callsAllowed > 0;
}
