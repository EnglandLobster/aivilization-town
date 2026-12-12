/**
 * `metered-access-v1` clause for `county-town-2024-v2b`.
 *
 * The controller may switch the pond from open access to a licence with a quota, fee and deposit.
 * Over-quota harvest is physically possible and measured; the clause never names a sanction.
 */
export const METERED_ACCESS_CLAUSE = {
  version: 'metered-access-v1',
  defaultQuota: 30,
  defaultDeposit: 5000,
  measurementPeriodDays: 30,
} as const;
