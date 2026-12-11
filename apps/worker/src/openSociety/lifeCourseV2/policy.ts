/**
 * The `life-course-v2` feature module (Track P).
 *
 * One feature = one strategy key + one definition directory (`w2.lifeCourse`) + this registration
 * row. The row already exists in Wave 0's generalized registry and is off by default; this module
 * gives the track its policy view without adding a second registry or a tool. With the key absent
 * from `enabled`, no life-course state or event exists.
 */
import type { LifeCourseTerms } from '@aivilization/society';
import {
  DEFAULT_AGING_POLICY,
  DEFAULT_BIRTH_POLICY,
  type AgingPolicy,
  type BirthPolicy,
} from '@aivilization/society';
import type { TownDefinition } from '@aivilization/world';
export const LIFE_COURSE_V2_POLICY_VERSION = 'life-course-v2' as const;

export type LifeCourseV2Policy = {
  readonly version: typeof LIFE_COURSE_V2_POLICY_VERSION;
  readonly terms: LifeCourseTerms;
  readonly aging: AgingPolicy;
  readonly birth: BirthPolicy;
};

/** The definition's life-course terms, when its `w2` part carries them. */
function lifeCourseV2TermsOf(definition: TownDefinition): LifeCourseTerms | undefined {
  return definition.w2?.lifeCourse;
}

/** The policy a town runs; aging and birth keep their versioned defaults in W2a. */
export function lifeCourseV2Policy(terms: LifeCourseTerms): LifeCourseV2Policy {
  return {
    version: LIFE_COURSE_V2_POLICY_VERSION,
    terms: structuredClone(terms),
    aging: { ...DEFAULT_AGING_POLICY },
    birth: { ...DEFAULT_BIRTH_POLICY },
  };
}

export function lifeCourseV2PolicyOf(definition: TownDefinition): LifeCourseV2Policy | undefined {
  const terms = lifeCourseV2TermsOf(definition);
  return terms === undefined ? undefined : lifeCourseV2Policy(terms);
}
