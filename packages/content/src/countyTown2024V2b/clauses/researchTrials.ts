import type { W2bTerms } from '@aivilization/world';

/**
 * `research-trials-v1` for `county-town-2024-v2b`: a resident may run three trials a day, the
 * landscape's measured roughness stays inside a narrow band, and the founding gate runs T5–T9.
 */
export const RESEARCH_TRIALS_CLAUSE: NonNullable<W2bTerms['researchTrials']> = {
  version: 'research-trials-v1',
  maxTrialsPerResident: 3,
  landscapeRoughness: 0.04,
  auditRules: ['T5', 'T6', 'T7', 'T8', 'T9'],
};
