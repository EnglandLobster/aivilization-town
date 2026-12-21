/**
 * `attestations-v1` clause for `county-town-2024-v2b`.
 *
 * The information-side clauses stay out of `W2bTerms` because `world` may not depend on
 * `information` (RFC W2b §3); the worker reads this data directly. Bounds only: no rating scale, no
 * weighting and no derived score can be expressed here.
 */
export const ATTESTATIONS_CLAUSE = {
  version: 'attestations-v1',
  maxTextChars: 4_000,
  maxFactRefs: 8,
} as const;
