/**
 * `escrow-adjudicator-v1` clause for `county-town-2024-v2b`.
 *
 * The floors are definition data: a clause may name longer windows but never shorter ones, and the
 * fee ceiling is an integer basis-point share of the escrow.
 */
export const ESCROW_ADJUDICATOR_CLAUSE = {
  version: 'escrow-adjudicator-v1',
  minimumHearingWindowMs: 86_400_000,
  minimumAppealWindowMs: 172_800_000,
  feeCapBps: 500,
} as const;
