/**
 * `condition-sources-v2` clause for `county-town-2024-v2b`.
 *
 * The collapsed closed set: committed facts, attestations, cases, published statistics and
 * the party's own registration. The set carries no rating, mean, vital sign or code-made score.
 */
export const CONDITION_SOURCES_CLAUSE = {
  version: 'condition-sources-v2',
  allowedKinds: [
    'clock',
    'self-fact',
    'common-account-balance',
    'resolution',
    'committed-fact',
    'attestation',
    'case',
    'statistics',
    'own-registry',
    'own-signature',
  ],
  suppressedStatisticsUnsatisfied: true,
} as const;
