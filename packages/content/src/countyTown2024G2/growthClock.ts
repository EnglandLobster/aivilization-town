/**
 * Generation-2 growth clock (owner 2026-12-13: the town must be able to grow inside a 2–7 day run).
 *
 * Three of the town's growth laws were measured in real life and could never finish in a run:
 * a pregnancy lasts 280 days, naturalization wants a year of residence and half a year of work, and
 * so no child was born (live run 12: seven pregnancies started, none due before day 283) and no
 * migrant became a townsman (they arrived on days 2–7). The laws stay the same laws; only their
 * clock is compressed, and it is said here once so a report can say it:
 *
 * - gestation 280 → 2 town days (about 140×);
 * - naturalization: 365 → 3 days of residence, 180 → 2 days of work, 30 → 2 days of arrears.
 *
 * Whether a couple has a child, whether a migrant claims residence, and who agrees, stay the
 * residents' decisions; this only makes the road short enough to walk.
 */
import type { TownDefinition } from '@aivilization/world';

export const G2_GESTATION_DAYS = 2;
export const G2_NATURALIZATION = {
  minimumResidentDays: 3,
  minimumEmployedDays: 2,
  maximumArrearsDays: 2,
} as const;

/** The definition with its growth laws on the g2 clock. */
export function withG2GrowthClock(definition: TownDefinition): TownDefinition {
  const lifeCourse = definition.w2?.lifeCourse;
  const naturalization = definition.w3?.naturalization;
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
    ...(definition.w3 === undefined || naturalization === undefined
      ? {}
      : {
          w3: {
            ...definition.w3,
            naturalization: { ...naturalization, ...G2_NATURALIZATION },
          },
        }),
  };
}
