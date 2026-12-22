/**
 * Generation-2 growth clock (owner 2026-12-13: the town must be able to grow inside a 2–7 day run).
 *
 * Four of the town's slow laws were measured in real life and could never finish in a run:
 * a pregnancy lasts 280 days, a newcomer's vote wants a year of residence and half a year of work,
 * utility billing settled every 30 days so no resident ever received a bill in a 7-day run, and
 * so no child was born (live run 12: seven pregnancies started, none due before day 283) and nobody
 * who moved here ever got the vote. The laws stay the same laws; only their
 * clock is compressed, and it is said here once so a report can say it:
 *
 * - gestation 280 → 2 town days (about 140×);
 * - a newcomer's vote: 365 → 3 days of residence, 180 → 2 days of work, 30 → 2 days of arrears;
 * - utility billing: 30 → 2 town days (so state-owned power & water stations bill households
 *   multiple times within a 2–7 day run).
 *
 * Whether a couple has a child, and who comes to live here, stay
 * people's own decisions; this only makes the road short enough to walk.
 */
import type { TownDefinition } from '@aivilization/world';

export const G2_GESTATION_DAYS = 2;
export const G2_UTILITY_BILLING_DAYS = 2;
export const G2_VOTING_QUALIFICATION = {
  minimumResidentDays: 3,
  minimumEmployedDays: 2,
  maximumArrearsDays: 2,
} as const;

/** The definition with its growth laws and utility billing cadence on the g2 clock. */
export function withG2GrowthClock(definition: TownDefinition): TownDefinition {
  const lifeCourse = definition.w2?.lifeCourse;
  const votingQualification = definition.w3?.votingQualification;
  const districts = definition.w3?.districts;
  const utilityLaw = districts?.utilityLaw;
  const nextW3 =
    definition.w3 === undefined
      ? undefined
      : {
          ...definition.w3,
          ...(votingQualification === undefined
            ? {}
            : {
                votingQualification: { ...votingQualification, ...G2_VOTING_QUALIFICATION },
              }),
          ...(districts === undefined || utilityLaw === undefined
            ? {}
            : {
                districts: {
                  ...districts,
                  utilityLaw: { ...utilityLaw, periodDays: G2_UTILITY_BILLING_DAYS },
                },
              }),
        };
  return {
    ...definition,
    ...(definition.w2 === undefined || lifeCourse === undefined
      ? {}
      : {
          w2: {
            ...definition.w2,
            lifeCourse: {
              ...lifeCourse,
              birth: { ...lifeCourse.birth, gestationDays: G2_GESTATION_DAYS },
            },
          },
        }),
    ...(nextW3 === undefined ? {} : { w3: nextW3 }),
  };
}
