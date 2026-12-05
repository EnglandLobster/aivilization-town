import type { PublicServiceProvisionTerms } from '@aivilization/society';
import { deepFreeze } from './deepFreeze';

/**
 * The v0 town's public service posts: which v0 occupations supply the school and the hospital and
 * how many residents one of them can serve at once. A repository choice, not a measurement, and
 * deliberately not part of `TOWN_DEFINITION_V0`, so the v0 digest does not move. A town that runs
 * public-service-provision-v1 supplies its own terms (or this baseline).
 */
export const V0_PUBLIC_SERVICE_PROVISION: PublicServiceProvisionTerms = deepFreeze({
  posts: [
    {
      service: 'education',
      placeKind: 'education',
      occupations: ['Principal', 'Teacher'],
      perStaff: 10,
    },
    {
      service: 'healthcare',
      placeKind: 'healthcare',
      occupations: ['Doctor', 'Hospital Director', 'Nurse'],
      perStaff: 4,
    },
  ],
  treasuryBackstop: false,
});
