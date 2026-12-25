import { createOpenSocietyManifest } from './manifest';
import { TOWN_LIFE_BODY, TOWN_LIFE_INTERRUPTS, TOWN_LIFE_ROUTINES } from './townLifeTerms';
import { countyTownG2DefinitionFor } from '@aivilization/content/countyTown2024G2';

/**
 * `county-town-2024-g2`: the sole canonical town profile.
 */
export const COUNTY_G2_PROFILE = 'county-g2';
/** Body layer bundle: body executor, routines, interrupt hook and readable time. */
export const TOWN_BODY_FEATURES = {
  body: true,
  routines: true,
  interrupts: true,
  readableTime: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** The body and life layers together. */
export function townLifeFeatures() {
  return {
    ...TOWN_BODY_FEATURES,
    nearby: true as const,
    mood: true as const,
    cityLedgers: true as const,
    attestedReviews: true as const,
    household: true as const,
    body: TOWN_LIFE_BODY,
    routines: TOWN_LIFE_ROUTINES,
    interrupts: TOWN_LIFE_INTERRUPTS,
  };
}
export function createTownManifest(input: Parameters<typeof createOpenSocietyManifest>[0] = {}) {
  const manifest = createOpenSocietyManifest({
    ...input,
    // A town's own definition says who lives there; the county's sizes bound only the county.
    ...(input.definition === undefined
      ? {
          definition:
            input.seed === undefined
              ? countyTownG2DefinitionFor(input.count ?? 150)
              : countyTownG2DefinitionFor(input.count ?? 150, input.seed),
        }
      : {}),
  });
  return { ...manifest, provenance: { ...manifest.provenance, runProfile: COUNTY_G2_PROFILE } };
}
